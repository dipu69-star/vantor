package com.example.extractor

import com.example.model.ExtractedMedia
import com.example.model.ExtractionErrorType
import com.example.model.ExtractionResult
import com.example.model.MediaCategory
import com.example.model.MediaFormat
import com.example.model.PlatformSource
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.net.URLDecoder

class DirectLinkExtractor(
    private val httpClient: OkHttpClient
) : Extractor {

    override val name: String = "DirectLinkExtractor"

    override fun canHandle(url: String, platform: PlatformSource): Boolean = true

    override suspend fun extract(
        url: String,
        platform: PlatformSource,
        serverUrl: String
    ): ExtractionResult {
        return try {
            val headRequest = Request.Builder()
                .url(url)
                .head()
                .header("User-Agent", BROWSER_USER_AGENT)
                .build()

            httpClient.newCall(headRequest).execute().use { headResp ->
                if (headResp.code == 405 || headResp.code == 403 || headResp.code == 400) {
                    // Some CDNs disallow HEAD; probe with ranged GET
                    return probeWithGet(url, platform)
                }
                if (!headResp.isSuccessful) {
                    return mapStatusError(headResp.code, platform)
                }

                val contentType = headResp.header("Content-Type")
                    ?.substringBefore(';')
                    ?.trim()
                    ?.lowercase()
                    .orEmpty()

                if (contentType.startsWith("text/html") || contentType.isEmpty()) {
                    return probeWithGet(url, platform)
                }

                buildDirectMediaResult(url, platform, headResp)
            }
        } catch (e: Exception) {
            ExtractionResult.Error(
                type = ExtractionErrorType.NETWORK_ERROR,
                message = e.localizedMessage ?: "Network error inspecting link"
            )
        }
    }

    private fun probeWithGet(url: String, platform: PlatformSource): ExtractionResult {
        val getRequest = Request.Builder()
            .url(url)
            .get()
            .header("User-Agent", BROWSER_USER_AGENT)
            .header("Range", "bytes=0-131071")
            .build()

        httpClient.newCall(getRequest).execute().use { resp ->
            if (!resp.isSuccessful && resp.code != 206) {
                return mapStatusError(resp.code, platform)
            }

            val contentType = resp.header("Content-Type")
                ?.substringBefore(';')
                ?.trim()
                ?.lowercase()
                .orEmpty()

            if (contentType.startsWith("text/html") || contentType.contains("xhtml")) {
                val html = resp.body?.string().orEmpty()
                return parseHtmlForMedia(url, platform, html)
            }

            return buildDirectMediaResult(url, platform, resp)
        }
    }

    private fun buildDirectMediaResult(
        url: String,
        platform: PlatformSource,
        response: Response
    ): ExtractionResult {
        val httpUrl = url.toHttpUrlOrNull()
        val contentType = response.header("Content-Type")
            ?.substringBefore(';')
            ?.trim()
            ?.lowercase()
            ?.ifBlank { "application/octet-stream" }
            ?: "application/octet-stream"

        val contentDisposition = response.header("Content-Disposition")
        val filename = parseFilenameFromDisposition(contentDisposition)
            ?: inferFilenameFromUrl(httpUrl, contentType)

        val ext = filename.substringAfterLast('.', "")
            .lowercase()
            .ifBlank { extFromMime(contentType) }

        val contentRangeTotal = response.header("Content-Range")
            ?.substringAfterLast('/')
            ?.toLongOrNull()
        val contentLength = contentRangeTotal ?: response.header("Content-Length")?.toLongOrNull()
        val supportsRange = response.header("Accept-Ranges")?.contains("bytes", ignoreCase = true) == true ||
            response.code == 206

        val category = categoryFromMimeAndExt(contentType, ext)
        val qualityLabel = when (category) {
            MediaCategory.VIDEO -> "Original Video (${ext.uppercase()})"
            MediaCategory.AUDIO -> "Original Audio (${ext.uppercase()})"
            MediaCategory.IMAGE -> "Original Image (${ext.uppercase()})"
            MediaCategory.OTHER -> "Direct File (${ext.uppercase()})"
        }

        val format = MediaFormat(
            id = "direct_${ext}",
            label = qualityLabel,
            quality = ext.uppercase(),
            ext = ext,
            mimeType = contentType,
            fileSizeBytes = contentLength,
            downloadUrl = url,
            isAudioOnly = category == MediaCategory.AUDIO,
            supportsRange = supportsRange,
            category = category
        )

        return ExtractionResult.Success(
            ExtractedMedia(
                sourceUrl = url,
                title = filename.substringBeforeLast('.').ifBlank { filename },
                uploader = httpUrl?.host,
                durationSec = null,
                thumbnailUrl = if (category == MediaCategory.IMAGE) url else null,
                platform = platform,
                formats = listOf(format)
            )
        )
    }

    internal fun parseHtmlForMedia(
        pageUrl: String,
        platform: PlatformSource,
        html: String
    ): ExtractionResult {
        val lowerHtml = html.lowercase()
        if (platform != PlatformSource.DIRECT) {
            when {
                "age-restricted" in lowerHtml || "verify your age" in lowerHtml ->
                    return ExtractionResult.Error(
                        type = ExtractionErrorType.AGE_RESTRICTED,
                        message = "Age-restricted content requires authentication."
                    )
                "this video is private" in lowerHtml || "private account" in lowerHtml ->
                    return ExtractionResult.Error(
                        type = ExtractionErrorType.PRIVATE_OR_LOGIN,
                        message = "This content is private or requires login."
                    )
                "video unavailable" in lowerHtml || "page isn't available" in lowerHtml ->
                    return ExtractionResult.Error(
                        type = ExtractionErrorType.DELETED_OR_NOT_FOUND,
                        message = "This post or video appears deleted or unavailable."
                    )
            }
        }

        val title = extractMetaContent(html, "og:title")
            ?: extractMetaContent(html, "twitter:title")
            ?: extractHtmlTitle(html)
            ?: (pageUrl.toHttpUrlOrNull()?.host ?: "Web Media")

        val thumbnail = resolveUrl(
            pageUrl,
            extractMetaContent(html, "og:image") ?: extractMetaContent(html, "twitter:image")
        )
        val uploader = extractMetaContent(html, "og:site_name")
            ?: pageUrl.toHttpUrlOrNull()?.host

        val candidateVideos = linkedSetOf<String>()
        val videoTagRegex = Regex("""<(?:video|source)[^>]+src=["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        videoTagRegex.findAll(html).forEach { match ->
            resolveUrl(pageUrl, match.groupValues[1])?.let { candidateVideos.add(it) }
        }

        val candidateAudio = linkedSetOf<String>()
        val audioTagRegex = Regex("""<audio[^>]+src=["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        audioTagRegex.findAll(html).forEach { match ->
            resolveUrl(pageUrl, match.groupValues[1])?.let { candidateAudio.add(it) }
        }

        val formats = mutableListOf<MediaFormat>()
        candidateVideos.forEachIndexed { idx, mediaUrl ->
            val ext = inferExtFromUrlString(mediaUrl, "mp4")
            val mime = mimeFromExt(ext)
            formats += MediaFormat(
                id = "page_video_$idx",
                label = "Public Video Stream (${ext.uppercase()})",
                quality = "HD",
                ext = ext,
                mimeType = mime,
                fileSizeBytes = null,
                downloadUrl = mediaUrl,
                isAudioOnly = false,
                supportsRange = true,
                category = MediaCategory.VIDEO
            )
        }

        candidateAudio.forEachIndexed { idx, audioUrl ->
            val ext = inferExtFromUrlString(audioUrl, "mp3")
            val mime = mimeFromExt(ext)
            formats += MediaFormat(
                id = "page_audio_$idx",
                label = "Audio Stream (${ext.uppercase()})",
                quality = ext.uppercase(),
                ext = ext,
                mimeType = mime,
                fileSizeBytes = null,
                downloadUrl = audioUrl,
                isAudioOnly = true,
                supportsRange = true,
                category = MediaCategory.AUDIO
            )
        }

        if (formats.isEmpty() && thumbnail != null && platform == PlatformSource.DIRECT) {
            val ext = inferExtFromUrlString(thumbnail, "jpg")
            formats += MediaFormat(
                id = "og_image_0",
                label = "Page Cover Image (${ext.uppercase()})",
                quality = "Original",
                ext = ext,
                mimeType = mimeFromExt(ext),
                fileSizeBytes = null,
                downloadUrl = thumbnail,
                isAudioOnly = false,
                supportsRange = true,
                category = MediaCategory.IMAGE
            )
        }

        if (formats.isEmpty()) {
            return ExtractionResult.Error(
                type = if (platform == PlatformSource.DIRECT) {
                    ExtractionErrorType.UNSUPPORTED_CONTENT
                } else {
                    ExtractionErrorType.BACKEND_REQUIRED
                },
                message = "No direct media stream found on page."
            )
        }

        return ExtractionResult.Success(
            ExtractedMedia(
                sourceUrl = pageUrl,
                title = decodeHtmlEntities(title),
                uploader = uploader,
                durationSec = null,
                thumbnailUrl = thumbnail,
                platform = platform,
                formats = formats
            )
        )
    }

    private fun mapStatusError(code: Int, platform: PlatformSource): ExtractionResult.Error {
        return when (code) {
            401, 403 -> ExtractionResult.Error(
                type = ExtractionErrorType.PRIVATE_OR_LOGIN,
                message = "HTTP $code: Access denied or login required."
            )
            404, 410 -> ExtractionResult.Error(
                type = ExtractionErrorType.DELETED_OR_NOT_FOUND,
                message = "HTTP $code: Content deleted or not found."
            )
            429 -> ExtractionResult.Error(
                type = ExtractionErrorType.RATE_LIMITED,
                message = "HTTP 429: Too many requests."
            )
            else -> ExtractionResult.Error(
                type = if (platform != PlatformSource.DIRECT) {
                    ExtractionErrorType.BACKEND_REQUIRED
                } else {
                    ExtractionErrorType.NETWORK_ERROR
                },
                message = "Server returned HTTP $code"
            )
        }
    }

    private fun parseFilenameFromDisposition(header: String?): String? {
        if (header.isNullOrBlank()) return null
        val utf8Match = Regex("""filename\*\s*=\s*UTF-8''([^;\s]+)""", RegexOption.IGNORE_CASE).find(header)
        if (utf8Match != null) {
            return runCatching { URLDecoder.decode(utf8Match.groupValues[1], "UTF-8") }.getOrNull()
                ?.replace(Regex("""[^\w.\- ()]"""), "_")
        }
        val plainMatch = Regex("""filename\s*=\s*"?([^";]+)"?""", RegexOption.IGNORE_CASE).find(header)
        return plainMatch?.groupValues?.get(1)?.trim()?.replace(Regex("""[^\w.\- ()]"""), "_")
    }

    private fun inferFilenameFromUrl(httpUrl: HttpUrl?, contentType: String): String {
        val rawSegment = httpUrl?.pathSegments?.lastOrNull { it.isNotBlank() }
        val clean = rawSegment?.substringBefore('?')?.replace(Regex("""[^\w.\- ()]"""), "_")
        if (!clean.isNullOrBlank() && clean.contains('.')) {
            return clean
        }
        val ext = extFromMime(contentType)
        val base = clean?.takeIf { it.isNotBlank() } ?: "saveit_${System.currentTimeMillis()}"
        return "$base.$ext"
    }

    private fun extractMetaContent(html: String, propertyName: String): String? {
        val pattern1 = Regex(
            """<meta[^>]+(?:property|name)=["']${Regex.escape(propertyName)}["'][^>]+content=["']([^"']+)["']""",
            RegexOption.IGNORE_CASE
        )
        val pattern2 = Regex(
            """<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${Regex.escape(propertyName)}["']""",
            RegexOption.IGNORE_CASE
        )
        return pattern1.find(html)?.groupValues?.get(1)
            ?: pattern2.find(html)?.groupValues?.get(1)
    }

    private fun extractHtmlTitle(html: String): String? {
        return Regex("""<title[^>]*>(.*?)</title>""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
            .find(html)?.groupValues?.get(1)?.trim()
    }

    private fun resolveUrl(baseUrl: String, candidate: String?): String? {
        if (candidate.isNullOrBlank()) return null
        val decoded = decodeHtmlEntities(candidate.trim())
        val base = baseUrl.toHttpUrlOrNull() ?: return decoded.toHttpUrlOrNull()?.toString()
        return base.resolve(decoded)?.toString()
    }

    private fun isLikelyDirectMediaUrl(url: String): Boolean {
        val lower = url.lowercase()
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return false
        return listOf(".mp4", ".m4v", ".webm", ".mov", ".mp3", ".m4a", ".ogg", ".wav", "video", "media", "cdn")
            .any { it in lower } || !lower.contains("/embed/")
    }

    private fun inferExtFromUrlString(url: String, fallback: String): String {
        val segment = url.toHttpUrlOrNull()?.pathSegments?.lastOrNull().orEmpty()
        val ext = segment.substringAfterLast('.', "").lowercase()
        return if (ext.length in 2..5 && ext.all { it.isLetterOrDigit() }) ext else fallback
    }

    private fun decodeHtmlEntities(input: String): String {
        return input
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
    }

    companion object {
        const val BROWSER_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    }
}

fun extFromMime(mimeType: String): String {
    return when (mimeType.lowercase()) {
        "video/mp4" -> "mp4"
        "video/webm" -> "webm"
        "video/quicktime" -> "mov"
        "video/x-matroska" -> "mkv"
        "audio/mpeg", "audio/mp3" -> "mp3"
        "audio/mp4", "audio/aac", "audio/x-m4a" -> "m4a"
        "audio/ogg" -> "ogg"
        "audio/wav", "audio/x-wav" -> "wav"
        "audio/flac" -> "flac"
        "image/jpeg" -> "jpg"
        "image/png" -> "png"
        "image/webp" -> "webp"
        "image/gif" -> "gif"
        "application/pdf" -> "pdf"
        "application/zip", "application/x-zip-compressed" -> "zip"
        else -> "bin"
    }
}

fun mimeFromExt(ext: String): String {
    return when (ext.lowercase()) {
        "mp4", "m4v" -> "video/mp4"
        "webm" -> "video/webm"
        "mov" -> "video/quicktime"
        "mkv" -> "video/x-matroska"
        "mp3" -> "audio/mpeg"
        "m4a", "aac" -> "audio/mp4"
        "ogg", "opus" -> "audio/ogg"
        "wav" -> "audio/wav"
        "flac" -> "audio/flac"
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "pdf" -> "application/pdf"
        "zip" -> "application/zip"
        else -> "application/octet-stream"
    }
}

fun categoryFromMimeAndExt(mimeType: String, ext: String): MediaCategory {
    val m = mimeType.lowercase()
    val e = ext.lowercase()
    return when {
        m.startsWith("video/") || e in setOf("mp4", "webm", "mkv", "mov", "m4v", "avi") -> MediaCategory.VIDEO
        m.startsWith("audio/") || e in setOf("mp3", "m4a", "aac", "ogg", "opus", "wav", "flac") -> MediaCategory.AUDIO
        m.startsWith("image/") || e in setOf("jpg", "jpeg", "png", "webp", "gif", "bmp") -> MediaCategory.IMAGE
        else -> MediaCategory.OTHER
    }
}
