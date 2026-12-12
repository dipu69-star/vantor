package com.example.download

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.example.data.DownloadEntity
import com.example.data.DownloadRepository
import com.example.extractor.DirectLinkExtractor
import com.example.extractor.UrlSecurityValidator
import com.example.model.DownloadStatus
import com.example.model.ExtractedMedia
import com.example.model.MediaFormat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

class DownloadEngine(
    private val context: Context,
    private val repository: DownloadRepository,
    private val httpClient: OkHttpClient = UrlSecurityValidator.createSafeOkHttpClient()
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeJobs = ConcurrentHashMap<String, Job>()
    private val scheduleMutex = Mutex()
    private val maxParallel = AtomicInteger(3)

    private val downloadsDir: File by lazy {
        File(context.filesDir, "downloads").apply { mkdirs() }
    }
    private val partialDir: File by lazy {
        File(downloadsDir, "partial").apply { mkdirs() }
    }

    init {
        // Recover interrupted DOWNLOADING items after process restart -> PAUSED or QUEUED
        scope.launch {
            val active = repository.getActive()
            active.forEach { entity ->
                repository.updateStatus(entity.id, DownloadStatus.PAUSED.name)
            }
            scheduleQueue()
        }
    }

    fun setMaxParallelDownloads(limit: Int) {
        maxParallel.set(limit.coerceIn(1, 5))
        scope.launch { scheduleQueue() }
    }

    suspend fun enqueueDownload(media: ExtractedMedia, format: MediaFormat): DownloadEntity {
        val id = UUID.randomUUID().toString()
        val safeBaseName = media.title
            .replace(Regex("""[^\w.\- ()]"""), "_")
            .trim()
            .take(80)
            .ifBlank { "saveit_${System.currentTimeMillis()}" }
        val ext = format.ext.ifBlank { "bin" }
        val fileName = if (safeBaseName.endsWith(".$ext", ignoreCase = true)) {
            safeBaseName
        } else {
            "$safeBaseName.$ext"
        }
        val partialFile = File(partialDir, "$id.part")

        val entity = DownloadEntity(
            id = id,
            sourceUrl = media.sourceUrl,
            downloadUrl = format.downloadUrl,
            title = media.title,
            fileName = fileName,
            thumbnailUrl = media.thumbnailUrl,
            platform = media.platform.name,
            formatLabel = format.label,
            ext = ext,
            mimeType = format.mimeType,
            category = format.category.name,
            status = DownloadStatus.QUEUED.name,
            downloadedBytes = 0L,
            totalBytes = format.fileSizeBytes ?: -1L,
            speedBytesPerSec = 0L,
            localFilePath = null,
            partialFilePath = partialFile.absolutePath,
            supportsRange = format.supportsRange,
            errorMessage = null,
            createdAt = System.currentTimeMillis(),
            updatedAt = System.currentTimeMillis()
        )
        repository.upsert(entity)
        scheduleQueue()
        return entity
    }

    fun pauseDownload(id: String) {
        scope.launch {
            activeJobs.remove(id)?.cancel(CancellationException("Paused by user"))
            val current = repository.getById(id) ?: return@launch
            if (current.statusEnum == DownloadStatus.DOWNLOADING || current.statusEnum == DownloadStatus.QUEUED) {
                repository.updateStatus(id, DownloadStatus.PAUSED.name)
            }
            scheduleQueue()
        }
    }

    fun resumeDownload(id: String) {
        scope.launch {
            val current = repository.getById(id) ?: return@launch
            if (current.statusEnum == DownloadStatus.PAUSED ||
                current.statusEnum == DownloadStatus.FAILED ||
                current.statusEnum == DownloadStatus.CANCELLED
            ) {
                repository.updateStatus(id, DownloadStatus.QUEUED.name, null)
                scheduleQueue()
            }
        }
    }

    fun cancelDownload(id: String) {
        scope.launch {
            activeJobs.remove(id)?.cancel(CancellationException("Cancelled by user"))
            val current = repository.getById(id)
            current?.partialFilePath?.let { runCatching { File(it).delete() } }
            repository.updateStatus(id, DownloadStatus.CANCELLED.name)
            scheduleQueue()
        }
    }

    fun deleteDownload(id: String) {
        scope.launch {
            activeJobs.remove(id)?.cancel(CancellationException("Deleted by user"))
            val current = repository.getById(id)
            current?.partialFilePath?.let { runCatching { File(it).delete() } }
            current?.localFilePath?.let { runCatching { File(it).delete() } }
            repository.deleteById(id)
            scheduleQueue()
        }
    }

    fun clearAll() {
        scope.launch {
            activeJobs.values.forEach { it.cancel(CancellationException("Cleared all")) }
            activeJobs.clear()
            downloadsDir.listFiles()?.forEach { file ->
                if (file.isDirectory) {
                    file.listFiles()?.forEach { it.delete() }
                } else {
                    file.delete()
                }
            }
            repository.deleteAll()
        }
    }

    private suspend fun scheduleQueue() {
        scheduleMutex.withLock {
            val queued = repository.getQueued()
            for (entity in queued) {
                if (activeJobs.size >= maxParallel.get()) break
                if (activeJobs.containsKey(entity.id)) continue
                val job = scope.launch {
                    runDownload(entity.id)
                }
                activeJobs[entity.id] = job
            }
        }
    }

    private suspend fun runDownload(id: String) {
        try {
            val entity = repository.getById(id) ?: return
            if (entity.statusEnum != DownloadStatus.QUEUED) return

            val partialFile = File(entity.partialFilePath ?: File(partialDir, "$id.part").absolutePath)
            partialFile.parentFile?.mkdirs()

            val existingBytes = if (entity.supportsRange && partialFile.exists()) {
                partialFile.length()
            } else {
                0L
            }

            repository.updateProgress(
                id = id,
                status = DownloadStatus.DOWNLOADING.name,
                downloadedBytes = existingBytes,
                totalBytes = entity.totalBytes,
                speed = 0L
            )

            val reqBuilder = Request.Builder()
                .url(entity.downloadUrl)
                .header("User-Agent", DirectLinkExtractor.BROWSER_USER_AGENT)
            if (existingBytes > 0L) {
                reqBuilder.header("Range", "bytes=$existingBytes-")
            }

            httpClient.newCall(reqBuilder.build()).execute().use { response ->
                if (!response.isSuccessful && response.code != 206) {
                    if (response.code == 416 && existingBytes > 0L) {
                        // Range not satisfiable; restart clean
                        partialFile.delete()
                        repository.updateStatus(id, DownloadStatus.QUEUED.name)
                        return
                    }
                    repository.updateStatus(
                        id,
                        DownloadStatus.FAILED.name,
                        "HTTP ${response.code}: ${response.message}"
                    )
                    return
                }

                val isAppend = response.code == 206 && existingBytes > 0L
                val body = response.body ?: run {
                    repository.updateStatus(id, DownloadStatus.FAILED.name, "Empty response stream")
                    return
                }

                val contentRangeTotal = response.header("Content-Range")
                    ?.substringAfterLast('/')
                    ?.toLongOrNull()
                val contentLength = body.contentLength()
                val totalBytes = when {
                    contentRangeTotal != null -> contentRangeTotal
                    isAppend && contentLength > 0 -> existingBytes + contentLength
                    contentLength > 0 -> contentLength
                    entity.totalBytes > 0 -> entity.totalBytes
                    else -> -1L
                }

                var downloaded = if (isAppend) existingBytes else 0L
                val buffer = ByteArray(16 * 1024)
                var lastReportTime = System.currentTimeMillis()
                var bytesSinceLastReport = 0L

                body.byteStream().use { input ->
                    FileOutputStream(partialFile, isAppend).use { output ->
                        while (scope.isActive) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            bytesSinceLastReport += read

                            val now = System.currentTimeMillis()
                            val elapsedMs = now - lastReportTime
                            if (elapsedMs >= 350L) {
                                val speed = (bytesSinceLastReport * 1000L) / elapsedMs.coerceAtLeast(1L)
                                repository.updateProgress(
                                    id = id,
                                    status = DownloadStatus.DOWNLOADING.name,
                                    downloadedBytes = downloaded,
                                    totalBytes = totalBytes,
                                    speed = speed
                                )
                                lastReportTime = now
                                bytesSinceLastReport = 0L
                            }
                        }
                        output.flush()
                    }
                }

                val finalFile = uniqueDestinationFile(entity.fileName)
                if (!partialFile.renameTo(finalFile)) {
                    partialFile.copyTo(finalFile, overwrite = true)
                    partialFile.delete()
                }

                val finalSize = finalFile.length()
                exportToPublicDownloads(finalFile, entity.fileName, entity.mimeType)
                repository.markCompleted(
                    id = id,
                    totalBytes = if (totalBytes > 0L) totalBytes.coerceAtLeast(finalSize) else finalSize,
                    localPath = finalFile.absolutePath
                )
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (e: Exception) {
            val current = repository.getById(id)
            if (current != null && current.statusEnum == DownloadStatus.DOWNLOADING) {
                repository.updateStatus(
                    id,
                    DownloadStatus.FAILED.name,
                    e.localizedMessage ?: "Download interrupted"
                )
            }
        } finally {
            activeJobs.remove(id)
            scheduleQueue()
        }
    }

    private fun uniqueDestinationFile(fileName: String): File {
        val base = fileName.substringBeforeLast('.', fileName)
        val ext = fileName.substringAfterLast('.', "")
        var candidate = File(downloadsDir, fileName)
        var counter = 1
        while (candidate.exists()) {
            val nextName = if (ext.isNotBlank()) "${base}_$counter.$ext" else "${base}_$counter"
            candidate = File(downloadsDir, nextName)
            counter++
        }
        return candidate
    }

    private fun exportToPublicDownloads(sourceFile: File, displayName: String, mimeType: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        runCatching {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, displayName)
                put(MediaStore.Downloads.MIME_TYPE, mimeType)
                put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/SaveIt")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return
            resolver.openOutputStream(uri)?.use { out ->
                FileInputStream(sourceFile).use { input ->
                    input.copyTo(out)
                }
            }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
        }
    }
}
