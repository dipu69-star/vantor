package com.example.extractor

import com.example.model.PlatformSource
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

sealed class UrlValidationResult {
    data class Valid(val httpUrl: HttpUrl, val platform: PlatformSource) : UrlValidationResult()
    data class InvalidUrl(val reason: String) : UrlValidationResult()
    data class SsrfBlocked(val reason: String) : UrlValidationResult()
}

object UrlSecurityValidator {

    private val blockedHostnames = setOf(
        "localhost",
        "localhost.localdomain",
        "ip6-localhost",
        "ip6-loopback",
        "metadata.google.internal",
        "metadata"
    )

    fun extractFirstUrl(text: String): String? {
        val trimmed = text.trim()
        val regex = Regex("""https?://[^\s<>"{}|\\^`\[\]]+""", RegexOption.IGNORE_CASE)
        return regex.find(trimmed)?.value?.trimEnd('.', ',', ';', ')', ']', '!', '"', '\'')
    }

    fun extractAllUrls(text: String): List<String> {
        val regex = Regex("""https?://[^\s<>"{}|\\^`\[\]]+""", RegexOption.IGNORE_CASE)
        return regex.findAll(text)
            .map { it.value.trimEnd('.', ',', ';', ')', ']', '!', '"', '\'') }
            .distinct()
            .toList()
    }

    fun detectPlatform(httpUrl: HttpUrl): PlatformSource {
        val host = httpUrl.host.lowercase()
        return when {
            host == "youtu.be" || host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com") ->
                PlatformSource.YOUTUBE
            host.endsWith("instagram.com") || host == "instagr.am" ->
                PlatformSource.INSTAGRAM
            host.endsWith("tiktok.com") || host == "vm.tiktok.com" || host == "vt.tiktok.com" ->
                PlatformSource.TIKTOK
            host.endsWith("facebook.com") || host == "fb.watch" || host.endsWith("fb.com") ->
                PlatformSource.FACEBOOK
            host == "x.com" || host.endsWith(".x.com") || host.endsWith("twitter.com") || host == "t.co" ->
                PlatformSource.TWITTER_X
            else -> PlatformSource.DIRECT
        }
    }

    fun validate(rawUrl: String): UrlValidationResult {
        val cleaned = rawUrl.trim()
        if (cleaned.isEmpty()) {
            return UrlValidationResult.InvalidUrl("Empty URL")
        }
        val httpUrl = cleaned.toHttpUrlOrNull()
            ?: return UrlValidationResult.InvalidUrl("Invalid URL syntax")

        if (httpUrl.scheme != "https" && httpUrl.scheme != "http") {
            return UrlValidationResult.InvalidUrl("Unsupported URL scheme: ${httpUrl.scheme}")
        }

        val host = httpUrl.host.lowercase()
        if (host in blockedHostnames ||
            host.endsWith(".local") ||
            host.endsWith(".internal") ||
            host.endsWith(".localhost") ||
            host.endsWith(".lan")
        ) {
            return UrlValidationResult.SsrfBlocked("Blocked internal hostname: $host")
        }

        return try {
            val addresses = InetAddress.getAllByName(host)
            if (addresses.isEmpty()) {
                return UrlValidationResult.InvalidUrl("Host could not be resolved")
            }
            for (addr in addresses) {
                if (isDisallowedAddress(addr)) {
                    return UrlValidationResult.SsrfBlocked("Blocked private/internal IP: ${addr.hostAddress}")
                }
            }
            UrlValidationResult.Valid(httpUrl, detectPlatform(httpUrl))
        } catch (_: UnknownHostException) {
            UrlValidationResult.InvalidUrl("Unknown host: $host")
        } catch (_: SecurityException) {
            UrlValidationResult.SsrfBlocked("Security restriction resolving host")
        }
    }

    fun isDisallowedAddress(address: InetAddress): Boolean {
        if (address.isAnyLocalAddress ||
            address.isLoopbackAddress ||
            address.isLinkLocalAddress ||
            address.isSiteLocalAddress ||
            address.isMulticastAddress
        ) {
            return true
        }

        val bytes = address.address
        if (address is Inet4Address && bytes.size == 4) {
            val b0 = bytes[0].toInt() and 0xFF
            val b1 = bytes[1].toInt() and 0xFF
            // 0.0.0.0/8
            if (b0 == 0) return true
            // 10.0.0.0/8
            if (b0 == 10) return true
            // 100.64.0.0/10 (Carrier-Grade NAT)
            if (b0 == 100 && b1 in 64..127) return true
            // 127.0.0.0/8
            if (b0 == 127) return true
            // 169.254.0.0/16 (Link-local / cloud metadata)
            if (b0 == 169 && b1 == 254) return true
            // 172.16.0.0/12
            if (b0 == 172 && b1 in 16..31) return true
            // 192.168.0.0/16
            if (b0 == 192 && b1 == 168) return true
            // 198.18.0.0/15 (Benchmarking)
            if (b0 == 198 && (b1 == 18 || b1 == 19)) return true
            // 224.0.0.0/4+ (Multicast/Reserved)
            if (b0 >= 224) return true
        } else if (address is Inet6Address && bytes.size == 16) {
            val firstByte = bytes[0].toInt() and 0xFF
            // Unique Local Address fc00::/7
            if ((firstByte and 0xFE) == 0xFC) return true
            // Link-local fe80::/10
            val secondByte = bytes[1].toInt() and 0xFF
            if (firstByte == 0xFE && (secondByte and 0xC0) == 0x80) return true
        }
        return false
    }

    /**
     * OkHttp client with connect-time DNS rebinding SSRF protection and strict timeouts.
     */
    fun createSafeOkHttpClient(): OkHttpClient {
        val safeDns = object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                val resolved = Dns.SYSTEM.lookup(hostname)
                val safe = resolved.filterNot { isDisallowedAddress(it) }
                if (safe.isEmpty()) {
                    throw UnknownHostException("SSRF protection blocked private IP for $hostname")
                }
                return safe
            }
        }

        return OkHttpClient.Builder()
            .dns(safeDns)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }
}
