package com.example

import com.example.extractor.UrlSecurityValidator
import com.example.extractor.UrlValidationResult
import com.example.model.PlatformSource
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

class SaveItSecurityTest {

    @Test
    fun blocksPrivateAndLoopbackIpAddresses() {
        assertTrue(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("127.0.0.1")))
        assertTrue(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("10.0.0.5")))
        assertTrue(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("192.168.1.1")))
        assertTrue(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("172.16.0.10")))
        assertTrue(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("169.254.169.254")))
        assertTrue(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("100.64.0.1")))
        assertTrue(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("::1")))
        assertFalse(UrlSecurityValidator.isDisallowedAddress(InetAddress.getByName("8.8.8.8")))
    }

    @Test
    fun blocksLocalhostAndInternalHostnames() {
        val localhostResult = UrlSecurityValidator.validate("http://localhost:8080/video.mp4")
        assertTrue(localhostResult is UrlValidationResult.SsrfBlocked)

        val metaResult = UrlSecurityValidator.validate("http://metadata.google.internal/computeMetadata/v1/")
        assertTrue(metaResult is UrlValidationResult.SsrfBlocked)

        val schemeResult = UrlSecurityValidator.validate("file:///etc/passwd")
        assertTrue(schemeResult is UrlValidationResult.InvalidUrl)
    }

    @Test
    fun detectsPlatformsAndExtractsUrls() {
        assertEquals(
            PlatformSource.YOUTUBE,
            UrlSecurityValidator.detectPlatform("https://www.youtube.com/watch?v=dQw4w9WgXcQ".toHttpUrl())
        )
        assertEquals(
            PlatformSource.INSTAGRAM,
            UrlSecurityValidator.detectPlatform("https://www.instagram.com/reel/abc123/".toHttpUrl())
        )
        assertEquals(
            PlatformSource.TIKTOK,
            UrlSecurityValidator.detectPlatform("https://vm.tiktok.com/ZM123/".toHttpUrl())
        )
        assertEquals(
            PlatformSource.FACEBOOK,
            UrlSecurityValidator.detectPlatform("https://fb.watch/xyz/".toHttpUrl())
        )
        assertEquals(
            PlatformSource.TWITTER_X,
            UrlSecurityValidator.detectPlatform("https://x.com/user/status/123".toHttpUrl())
        )
        assertEquals(
            PlatformSource.DIRECT,
            UrlSecurityValidator.detectPlatform("https://cdn.example.com/sample.mp4".toHttpUrl())
        )

        val urls = UrlSecurityValidator.extractAllUrls(
            "Check https://example.com/a.mp4 and also https://example.org/b.mp3!"
        )
        assertEquals(listOf("https://example.com/a.mp4", "https://example.org/b.mp3"), urls)
    }
}
