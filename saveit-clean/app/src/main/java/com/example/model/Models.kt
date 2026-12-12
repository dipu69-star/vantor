package com.example.model

enum class ThemeMode {
    LIGHT,
    DARK,
    SYSTEM
}

enum class AppLanguage(val code: String, val displayName: String) {
    EN("en", "English"),
    BN("bn", "বাংলা")
}

enum class QualityPreference(val label: String, val targetHeight: Int) {
    Q1080P("1080p", 1080),
    Q720P("720p", 720),
    Q480P("480p", 480),
    Q360P("360p", 360),
    AUDIO_MP3("MP3 Audio", 0)
}

enum class PlatformSource(val displayName: String) {
    YOUTUBE("YouTube"),
    INSTAGRAM("Instagram"),
    TIKTOK("TikTok"),
    FACEBOOK("Facebook"),
    TWITTER_X("X / Twitter"),
    DIRECT("Direct Link")
}

enum class MediaCategory {
    VIDEO,
    AUDIO,
    IMAGE,
    OTHER
}

enum class DownloadStatus {
    QUEUED,
    DOWNLOADING,
    PAUSED,
    COMPLETED,
    FAILED,
    CANCELLED
}

enum class SortOrder {
    NEWEST,
    NAME_ASC,
    SIZE_DESC
}

data class MediaFormat(
    val id: String,
    val label: String,
    val quality: String,
    val ext: String,
    val mimeType: String,
    val fileSizeBytes: Long?,
    val downloadUrl: String,
    val isAudioOnly: Boolean = false,
    val supportsRange: Boolean = true,
    val category: MediaCategory = MediaCategory.OTHER
)

data class PlaylistItem(
    val id: String,
    val title: String,
    val url: String,
    val durationSec: Long? = null,
    val thumbnailUrl: String? = null,
    val selected: Boolean = true
)

data class ExtractedMedia(
    val sourceUrl: String,
    val title: String,
    val uploader: String?,
    val durationSec: Long?,
    val thumbnailUrl: String?,
    val platform: PlatformSource,
    val formats: List<MediaFormat>,
    val playlistItems: List<PlaylistItem> = emptyList(),
    val isPlaylist: Boolean = false
)

enum class ExtractionErrorType {
    INVALID_URL,
    SSRF_BLOCKED,
    PRIVATE_OR_LOGIN,
    DELETED_OR_NOT_FOUND,
    AGE_RESTRICTED,
    RATE_LIMITED,
    BACKEND_REQUIRED,
    NETWORK_ERROR,
    UNSUPPORTED_CONTENT
}

sealed class ExtractionResult {
    data class Success(val media: ExtractedMedia) : ExtractionResult()
    data class Error(
        val type: ExtractionErrorType,
        val message: String,
        val detail: String? = null
    ) : ExtractionResult()
}

data class UserSettings(
    val themeMode: ThemeMode = ThemeMode.DARK,
    val language: AppLanguage = AppLanguage.EN,
    val defaultQuality: QualityPreference = QualityPreference.Q1080P,
    val parallelDownloads: Int = 3,
    val backendServerUrl: String = "",
    val onboardingCompleted: Boolean = false,
    val legalAccepted: Boolean = false
)
