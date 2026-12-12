package com.example.ui

import android.app.Application
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.DownloadEntity
import com.example.data.DownloadRepository
import com.example.data.SaveItDatabase
import com.example.data.SettingsDataStore
import com.example.download.DownloadEngine
import com.example.extractor.ExtractorRegistry
import com.example.extractor.UrlSecurityValidator
import com.example.model.AppLanguage
import com.example.model.ExtractedMedia
import com.example.model.ExtractionErrorType
import com.example.model.ExtractionResult
import com.example.model.MediaFormat
import com.example.model.PlaylistItem
import com.example.model.QualityPreference
import com.example.model.ThemeMode
import com.example.model.UserSettings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.io.File

sealed class ExtractionUiState {
    data object Idle : ExtractionUiState()
    data class Loading(val url: String) : ExtractionUiState()
    data class Loaded(val media: ExtractedMedia) : ExtractionUiState()
    data class BatchSummary(val queuedCount: Int, val failedCount: Int) : ExtractionUiState()
    data class Failed(val errorType: ExtractionErrorType, val detail: String?) : ExtractionUiState()
}

class SaveItViewModel(application: Application) : AndroidViewModel(application) {

    private val settingsStore = SettingsDataStore(application)
    private val database = SaveItDatabase.getInstance(application)
    private val repository = DownloadRepository(database.downloadDao())
    private val extractorRegistry = ExtractorRegistry()
    private val downloadEngine = DownloadEngine(application, repository)

    val settings: StateFlow<UserSettings> = settingsStore.settingsFlow
        .stateIn(
            scope = viewModelScope,
            started = SharingStarted.Eagerly,
            initialValue = UserSettings()
        )

    val downloads: StateFlow<List<DownloadEntity>> = repository.allDownloads
        .stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(5000),
            initialValue = emptyList()
        )

    private val _urlInput = MutableStateFlow("")
    val urlInput: StateFlow<String> = _urlInput.asStateFlow()

    private val _batchInput = MutableStateFlow("")
    val batchInput: StateFlow<String> = _batchInput.asStateFlow()

    private val _isBatchMode = MutableStateFlow(false)
    val isBatchMode: StateFlow<Boolean> = _isBatchMode.asStateFlow()

    private val _extractionState = MutableStateFlow<ExtractionUiState>(ExtractionUiState.Idle)
    val extractionState: StateFlow<ExtractionUiState> = _extractionState.asStateFlow()

    private val _clipboardUrl = MutableStateFlow<String?>(null)
    val clipboardUrl: StateFlow<String?> = _clipboardUrl.asStateFlow()

    private var dismissedClipboardUrl: String? = null

    private val _serverHealth = MutableStateFlow<Boolean?>(null)
    val serverHealth: StateFlow<Boolean?> = _serverHealth.asStateFlow()

    private val _isCheckingHealth = MutableStateFlow(false)
    val isCheckingHealth: StateFlow<Boolean> = _isCheckingHealth.asStateFlow()

    private val _activePlayerItem = MutableStateFlow<DownloadEntity?>(null)
    val activePlayerItem: StateFlow<DownloadEntity?> = _activePlayerItem.asStateFlow()

    init {
        viewModelScope.launch {
            settings.collectLatest { userSettings ->
                downloadEngine.setMaxParallelDownloads(userSettings.parallelDownloads)
            }
        }
    }

    fun updateUrlInput(value: String) {
        _urlInput.value = value
        if (_extractionState.value is ExtractionUiState.Failed) {
            _extractionState.value = ExtractionUiState.Idle
        }
    }

    fun updateBatchInput(value: String) {
        _batchInput.value = value
    }

    fun setBatchMode(enabled: Boolean) {
        _isBatchMode.value = enabled
        _extractionState.value = ExtractionUiState.Idle
    }

    fun clearExtraction() {
        _extractionState.value = ExtractionUiState.Idle
    }

    fun handleSharedText(sharedText: String) {
        val url = UrlSecurityValidator.extractFirstUrl(sharedText) ?: return
        _isBatchMode.value = false
        _urlInput.value = url
        extractUrl(url)
    }

    fun checkClipboard() {
        val cm = getApplication<Application>()
            .getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        val clip = cm.primaryClip ?: return
        if (clip.itemCount == 0) return
        val text = clip.getItemAt(0).coerceToText(getApplication())?.toString().orEmpty()
        val found = UrlSecurityValidator.extractFirstUrl(text)
        if (found != null && found != dismissedClipboardUrl && found != _urlInput.value) {
            _clipboardUrl.value = found
        }
    }

    fun pasteFromClipboard(): Boolean {
        val cm = getApplication<Application>()
            .getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
        val clip = cm.primaryClip ?: return false
        if (clip.itemCount == 0) return false
        val text = clip.getItemAt(0).coerceToText(getApplication())?.toString().orEmpty()
        if (_isBatchMode.value) {
            _batchInput.value = text
            return true
        }
        val url = UrlSecurityValidator.extractFirstUrl(text) ?: text.trim()
        if (url.isNotBlank()) {
            _urlInput.value = url
            _clipboardUrl.value = null
            return true
        }
        return false
    }

    fun useClipboardCandidate() {
        val url = _clipboardUrl.value ?: return
        _clipboardUrl.value = null
        dismissedClipboardUrl = url
        _isBatchMode.value = false
        _urlInput.value = url
        extractUrl(url)
    }

    fun dismissClipboardCandidate() {
        dismissedClipboardUrl = _clipboardUrl.value
        _clipboardUrl.value = null
    }

    fun extractUrl(targetUrl: String = _urlInput.value) {
        val trimmed = targetUrl.trim()
        if (trimmed.isEmpty()) {
            _extractionState.value = ExtractionUiState.Failed(ExtractionErrorType.INVALID_URL, null)
            return
        }
        viewModelScope.launch {
            _extractionState.value = ExtractionUiState.Loading(trimmed)
            val result = extractorRegistry.extract(trimmed, settings.value.backendServerUrl)
            _extractionState.value = when (result) {
                is ExtractionResult.Success -> ExtractionUiState.Loaded(result.media)
                is ExtractionResult.Error -> ExtractionUiState.Failed(result.type, result.detail ?: result.message)
            }
        }
    }

    fun extractAndQueueBatch() {
        val urls = UrlSecurityValidator.extractAllUrls(_batchInput.value)
        if (urls.isEmpty()) {
            _extractionState.value = ExtractionUiState.Failed(ExtractionErrorType.INVALID_URL, null)
            return
        }
        viewModelScope.launch {
            _extractionState.value = ExtractionUiState.Loading("${urls.size} URLs")
            var queued = 0
            var failed = 0
            val serverUrl = settings.value.backendServerUrl
            val pref = settings.value.defaultQuality
            for (url in urls) {
                when (val res = extractorRegistry.extract(url, serverUrl)) {
                    is ExtractionResult.Success -> {
                        val best = pickPreferredFormat(res.media.formats, pref)
                        if (best != null) {
                            downloadEngine.enqueueDownload(res.media, best)
                            queued++
                        } else {
                            failed++
                        }
                    }
                    is ExtractionResult.Error -> failed++
                }
            }
            _extractionState.value = ExtractionUiState.BatchSummary(queued, failed)
        }
    }

    fun startDownload(media: ExtractedMedia, format: MediaFormat) {
        viewModelScope.launch {
            downloadEngine.enqueueDownload(media, format)
            _extractionState.value = ExtractionUiState.Idle
        }
    }

    fun startPlaylistDownloads(
        media: ExtractedMedia,
        selectedItems: List<PlaylistItem>,
        preferredQuality: QualityPreference
    ) {
        viewModelScope.launch {
            _extractionState.value = ExtractionUiState.Idle
            val serverUrl = settings.value.backendServerUrl
            for (item in selectedItems) {
                val res = extractorRegistry.extract(item.url, serverUrl)
                if (res is ExtractionResult.Success) {
                    val fmt = pickPreferredFormat(res.media.formats, preferredQuality)
                    if (fmt != null) {
                        downloadEngine.enqueueDownload(res.media, fmt)
                    }
                }
            }
        }
    }

    fun pickPreferredFormat(formats: List<MediaFormat>, pref: QualityPreference): MediaFormat? {
        if (formats.isEmpty()) return null
        if (pref == QualityPreference.AUDIO_MP3) {
            return formats.firstOrNull { it.isAudioOnly } ?: formats.first()
        }
        return formats.firstOrNull { it.quality.contains(pref.label, ignoreCase = true) }
            ?: formats.firstOrNull { !it.isAudioOnly }
            ?: formats.first()
    }

    fun pauseDownload(id: String) = downloadEngine.pauseDownload(id)
    fun resumeDownload(id: String) = downloadEngine.resumeDownload(id)
    fun cancelDownload(id: String) = downloadEngine.cancelDownload(id)
    fun deleteDownload(id: String) = downloadEngine.deleteDownload(id)
    fun clearAllHistory() = downloadEngine.clearAll()

    fun openMediaPlayer(entity: DownloadEntity) {
        _activePlayerItem.value = entity
    }

    fun closeMediaPlayer() {
        _activePlayerItem.value = null
    }

    fun shareDownloadedFile(context: Context, entity: DownloadEntity) {
        val path = entity.localFilePath ?: return
        val file = File(path)
        if (!file.exists()) return
        runCatching {
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                file
            )
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = entity.mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(Intent.createChooser(intent, entity.fileName))
        }
    }

    fun openFileExternally(context: Context, entity: DownloadEntity) {
        val path = entity.localFilePath ?: return
        val file = File(path)
        if (!file.exists()) return
        runCatching {
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                file
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, entity.mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(Intent.createChooser(intent, entity.fileName))
        }
    }

    // Settings mutators
    fun setThemeMode(mode: ThemeMode) = viewModelScope.launch { settingsStore.setThemeMode(mode) }
    fun setLanguage(lang: AppLanguage) = viewModelScope.launch { settingsStore.setLanguage(lang) }
    fun setDefaultQuality(q: QualityPreference) = viewModelScope.launch { settingsStore.setDefaultQuality(q) }
    fun setParallelDownloads(count: Int) = viewModelScope.launch { settingsStore.setParallelDownloads(count) }
    fun setBackendServerUrl(url: String) = viewModelScope.launch {
        settingsStore.setBackendServerUrl(url)
        _serverHealth.value = null
    }
    fun completeOnboarding() = viewModelScope.launch { settingsStore.completeOnboarding() }
    fun acceptLegal() = viewModelScope.launch { settingsStore.acceptLegal() }

    fun testServerHealth(url: String) {
        viewModelScope.launch {
            _isCheckingHealth.value = true
            _serverHealth.value = extractorRegistry.checkServerHealth(url)
            _isCheckingHealth.value = false
        }
    }
}
