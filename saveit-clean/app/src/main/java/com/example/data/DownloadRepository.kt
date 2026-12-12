package com.example.data

import kotlinx.coroutines.flow.Flow

class DownloadRepository(private val dao: DownloadDao) {
    val allDownloads: Flow<List<DownloadEntity>> = dao.observeAll()

    suspend fun getById(id: String): DownloadEntity? = dao.getById(id)

    suspend fun getQueued(): List<DownloadEntity> = dao.getQueued()

    suspend fun getActive(): List<DownloadEntity> = dao.getActive()

    suspend fun upsert(entity: DownloadEntity) = dao.upsert(entity)

    suspend fun updateProgress(
        id: String,
        status: String,
        downloadedBytes: Long,
        totalBytes: Long,
        speed: Long
    ) {
        dao.updateProgress(
            id = id,
            status = status,
            downloadedBytes = downloadedBytes,
            totalBytes = totalBytes,
            speed = speed,
            updatedAt = System.currentTimeMillis()
        )
    }

    suspend fun updateStatus(id: String, status: String, errorMessage: String? = null) {
        dao.updateStatus(
            id = id,
            status = status,
            errorMessage = errorMessage,
            updatedAt = System.currentTimeMillis()
        )
    }

    suspend fun markCompleted(id: String, totalBytes: Long, localPath: String) {
        dao.markCompleted(
            id = id,
            totalBytes = totalBytes,
            localPath = localPath,
            updatedAt = System.currentTimeMillis()
        )
    }

    suspend fun deleteById(id: String) = dao.deleteById(id)

    suspend fun deleteAll() = dao.deleteAll()
}
