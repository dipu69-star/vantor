package com.example.extractor

import com.example.model.ExtractionErrorType
import com.example.model.ExtractionResult
import com.example.model.PlatformSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient

interface Extractor {
    val name: String
    fun canHandle(url: String, platform: PlatformSource): Boolean
    suspend fun extract(url: String, platform: PlatformSource, serverUrl: String): ExtractionResult
}

class ExtractorRegistry(
    private val httpClient: OkHttpClient = UrlSecurityValidator.createSafeOkHttpClient()
) {
    private val directLinkExtractor = DirectLinkExtractor(httpClient)

    suspend fun extract(rawUrl: String, backendServerUrl: String): ExtractionResult =
        withContext(Dispatchers.IO) {
            val cleanUrl = UrlSecurityValidator.extractFirstUrl(rawUrl) ?: rawUrl.trim()
            when (val validation = UrlSecurityValidator.validate(cleanUrl)) {
                is UrlValidationResult.InvalidUrl -> ExtractionResult.Error(
                    type = ExtractionErrorType.INVALID_URL,
                    message = validation.reason
                )
                is UrlValidationResult.SsrfBlocked -> ExtractionResult.Error(
                    type = ExtractionErrorType.SSRF_BLOCKED,
                    message = validation.reason
                )
                is UrlValidationResult.Valid -> {
                    val url = validation.httpUrl.toString()
                    val platform = validation.platform

                    if (platform != PlatformSource.DIRECT) {
                        return@withContext ExtractionResult.Error(
                            type = ExtractionErrorType.UNSUPPORTED_CONTENT,
                            message = "${platform.displayName} links are not supported. Please paste a direct file link (mp4, mp3, pdf, zip, image, etc.) instead."
                        )
                    }
                    directLinkExtractor.extract(url, platform, backendServerUrl)
                }
            }
        }

    suspend fun checkServerHealth(serverUrl: String): Boolean = false
}
