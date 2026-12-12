package com.example.ui

import androidx.compose.ui.graphics.Color
import com.example.localization.AppStrings
import com.example.model.ExtractionErrorType
import com.example.model.PlatformSource
import java.util.Locale

fun formatBytes(bytes: Long): String {
    if (bytes < 0L) return "—"
    if (bytes < 1024L) return "$bytes B"
    val kb = bytes / 1024.0
    if (kb < 1024.0) return String.format(Locale.US, "%.1f KB", kb)
    val mb = kb / 1024.0
    if (mb < 1024.0) return String.format(Locale.US, "%.1f MB", mb)
    val gb = mb / 1024.0
    return String.format(Locale.US, "%.2f GB", gb)
}

fun formatSpeed(bytesPerSec: Long): String {
    if (bytesPerSec <= 0L) return ""
    return "${formatBytes(bytesPerSec)}/s"
}

fun formatDuration(seconds: Long?): String {
    if (seconds == null || seconds <= 0L) return ""
    val hrs = seconds / 3600
    val mins = (seconds % 3600) / 60
    val secs = seconds % 60
    return if (hrs > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs)
    } else {
        String.format(Locale.US, "%02d:%02d", mins, secs)
    }
}

fun platformBadgeColor(platform: PlatformSource): Color = when (platform) {
    PlatformSource.YOUTUBE -> Color(0xFFFF0033)
    PlatformSource.INSTAGRAM -> Color(0xFFE1306C)
    PlatformSource.TIKTOK -> Color(0xFF00D4FF)
    PlatformSource.FACEBOOK -> Color(0xFF1877F2)
    PlatformSource.TWITTER_X -> Color(0xFF64748B)
    PlatformSource.DIRECT -> Color(0xFF10B981)
}

fun localizedExtractionError(type: ExtractionErrorType, s: AppStrings): String = when (type) {
    ExtractionErrorType.INVALID_URL -> s.errInvalidUrl
    ExtractionErrorType.SSRF_BLOCKED -> s.errSsrfBlocked
    ExtractionErrorType.PRIVATE_OR_LOGIN -> s.errPrivateLogin
    ExtractionErrorType.DELETED_OR_NOT_FOUND -> s.errDeletedNotFound
    ExtractionErrorType.AGE_RESTRICTED -> s.errAgeRestricted
    ExtractionErrorType.RATE_LIMITED -> s.errRateLimited
    ExtractionErrorType.BACKEND_REQUIRED -> s.errBackendRequired
    ExtractionErrorType.NETWORK_ERROR -> s.errNetwork
    ExtractionErrorType.UNSUPPORTED_CONTENT -> s.errUnsupported
}
