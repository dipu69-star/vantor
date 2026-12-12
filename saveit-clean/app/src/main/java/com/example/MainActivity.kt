package com.example

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.example.localization.LocalAppStrings
import com.example.localization.stringsFor
import com.example.model.DownloadStatus
import com.example.ui.DownloadsScreen
import com.example.ui.ExtractionUiState
import com.example.ui.FormatPickerSheet
import com.example.ui.HomeScreen
import com.example.ui.LegalNoticeDialog
import com.example.ui.LibraryScreen
import com.example.ui.MediaPlayerDialog
import com.example.ui.OnboardingScreen
import com.example.ui.SaveItViewModel
import com.example.ui.SettingsScreen
import com.example.ui.SplashScreen
import com.example.ui.theme.SaveItTheme
import kotlinx.coroutines.delay

const val ROUTE_HOME = "home"
const val ROUTE_DOWNLOADS = "downloads"
const val ROUTE_LIBRARY = "library"
const val ROUTE_SETTINGS = "settings"

class MainActivity : ComponentActivity() {

    private val viewModel: SaveItViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleIncomingShare(intent)

        setContent {
            SaveItAppRoot(viewModel = viewModel)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingShare(intent)
    }

    private fun handleIncomingShare(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
            viewModel.handleSharedText(sharedText)
        }
    }
}

private data class NavDestinationItem(
    val route: String,
    val label: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector
)

@Composable
fun SaveItAppRoot(viewModel: SaveItViewModel) {
    val settings by viewModel.settings.collectAsStateWithLifecycle()
    val downloads by viewModel.downloads.collectAsStateWithLifecycle()
    val urlInput by viewModel.urlInput.collectAsStateWithLifecycle()
    val batchInput by viewModel.batchInput.collectAsStateWithLifecycle()
    val isBatchMode by viewModel.isBatchMode.collectAsStateWithLifecycle()
    val extractionState by viewModel.extractionState.collectAsStateWithLifecycle()
    val clipboardUrl by viewModel.clipboardUrl.collectAsStateWithLifecycle()
    val serverHealth by viewModel.serverHealth.collectAsStateWithLifecycle()
    val isCheckingHealth by viewModel.isCheckingHealth.collectAsStateWithLifecycle()
    val activePlayerItem by viewModel.activePlayerItem.collectAsStateWithLifecycle()

    var showSplash by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        delay(850)
        showSplash = false
    }

    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                viewModel.checkClipboard()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val strings = remember(settings.language) { stringsFor(settings.language) }
    val context = LocalContext.current

    CompositionLocalProvider(LocalAppStrings provides strings) {
        SaveItTheme(themeMode = settings.themeMode) {
            when {
                showSplash -> SplashScreen()
                !settings.onboardingCompleted -> OnboardingScreen(
                    onFinished = { viewModel.completeOnboarding() }
                )
                else -> {
                    val navController = rememberNavController()
                    val backStackEntry by navController.currentBackStackEntryAsState()
                    val currentRoute = backStackEntry?.destination?.route ?: ROUTE_HOME

                    val activeDownloadsCount = remember(downloads) {
                        downloads.count {
                            it.statusEnum == DownloadStatus.DOWNLOADING ||
                                it.statusEnum == DownloadStatus.QUEUED
                        }
                    }

                    val navItems = listOf(
                        NavDestinationItem(ROUTE_HOME, strings.navHome, Icons.Rounded.Home, Icons.Outlined.Home),
                        NavDestinationItem(ROUTE_DOWNLOADS, strings.navDownloads, Icons.Rounded.Download, Icons.Outlined.Download),
                        NavDestinationItem(ROUTE_LIBRARY, strings.navLibrary, Icons.Rounded.Folder, Icons.Outlined.Folder),
                        NavDestinationItem(ROUTE_SETTINGS, strings.navSettings, Icons.Rounded.Settings, Icons.Outlined.Settings)
                    )

                    val navigateTo: (String) -> Unit = { route ->
                        navController.navigate(route) {
                            popUpTo(navController.graph.findStartDestination().id) {
                                saveState = true
                            }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }

                    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                        val useRail = maxWidth >= 600.dp

                        Scaffold(
                            modifier = Modifier.fillMaxSize(),
                            contentWindowInsets = WindowInsets.safeDrawing,
                            bottomBar = {
                                if (!useRail) {
                                    NavigationBar(
                                        containerColor = MaterialTheme.colorScheme.surface
                                    ) {
                                        navItems.forEach { item ->
                                            val selected = currentRoute == item.route
                                            NavigationBarItem(
                                                selected = selected,
                                                onClick = { navigateTo(item.route) },
                                                icon = {
                                                    NavIconWithBadge(
                                                        icon = if (selected) item.selectedIcon else item.unselectedIcon,
                                                        label = item.label,
                                                        badgeCount = if (item.route == ROUTE_DOWNLOADS) activeDownloadsCount else 0
                                                    )
                                                },
                                                label = { Text(item.label) },
                                                modifier = Modifier.testTag("nav_${item.route}")
                                            )
                                        }
                                    }
                                }
                            }
                        ) { innerPadding ->
                            Row(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(innerPadding)
                            ) {
                                if (useRail) {
                                    NavigationRail(
                                        containerColor = MaterialTheme.colorScheme.surface
                                    ) {
                                        navItems.forEach { item ->
                                            val selected = currentRoute == item.route
                                            NavigationRailItem(
                                                selected = selected,
                                                onClick = { navigateTo(item.route) },
                                                icon = {
                                                    NavIconWithBadge(
                                                        icon = if (selected) item.selectedIcon else item.unselectedIcon,
                                                        label = item.label,
                                                        badgeCount = if (item.route == ROUTE_DOWNLOADS) activeDownloadsCount else 0
                                                    )
                                                },
                                                label = { Text(item.label) },
                                                modifier = Modifier.testTag("rail_${item.route}")
                                            )
                                        }
                                    }
                                }

                                NavHost(
                                    navController = navController,
                                    startDestination = ROUTE_HOME,
                                    modifier = Modifier.weight(1f)
                                ) {
                                    composable(ROUTE_HOME) {
                                        HomeScreen(
                                            urlInput = urlInput,
                                            batchInput = batchInput,
                                            isBatchMode = isBatchMode,
                                            clipboardUrl = clipboardUrl,
                                            extractionState = extractionState,
                                            recentDownloads = downloads,
                                            onUrlChange = viewModel::updateUrlInput,
                                            onBatchChange = viewModel::updateBatchInput,
                                            onToggleBatchMode = viewModel::setBatchMode,
                                            onPasteClick = { viewModel.pasteFromClipboard() },
                                            onExtractClick = { viewModel.extractUrl() },
                                            onBatchExtractClick = { viewModel.extractAndQueueBatch() },
                                            onUseClipboard = viewModel::useClipboardCandidate,
                                            onDismissClipboard = viewModel::dismissClipboardCandidate,
                                            onViewAllDownloads = { navigateTo(ROUTE_DOWNLOADS) },
                                            onOpenDownload = { entity ->
                                                if (entity.statusEnum == DownloadStatus.COMPLETED) {
                                                    viewModel.openMediaPlayer(entity)
                                                } else {
                                                    navigateTo(ROUTE_DOWNLOADS)
                                                }
                                            }
                                        )
                                    }
                                    composable(ROUTE_DOWNLOADS) {
                                        DownloadsScreen(
                                            downloads = downloads,
                                            onPause = viewModel::pauseDownload,
                                            onResume = viewModel::resumeDownload,
                                            onCancel = viewModel::cancelDownload,
                                            onRetry = viewModel::resumeDownload,
                                            onOpen = viewModel::openMediaPlayer,
                                            onShare = { entity -> viewModel.shareDownloadedFile(context, entity) },
                                            onDelete = viewModel::deleteDownload
                                        )
                                    }
                                    composable(ROUTE_LIBRARY) {
                                        LibraryScreen(
                                            downloads = downloads,
                                            onPlay = viewModel::openMediaPlayer,
                                            onShare = { entity -> viewModel.shareDownloadedFile(context, entity) },
                                            onDelete = viewModel::deleteDownload
                                        )
                                    }
                                    composable(ROUTE_SETTINGS) {
                                        SettingsScreen(
                                            settings = settings,
                                            serverHealth = serverHealth,
                                            isCheckingHealth = isCheckingHealth,
                                            onThemeChange = viewModel::setThemeMode,
                                            onLanguageChange = viewModel::setLanguage,
                                            onQualityChange = viewModel::setDefaultQuality,
                                            onParallelChange = viewModel::setParallelDownloads,
                                            onBackendUrlChange = viewModel::setBackendServerUrl,
                                            onTestServerHealth = viewModel::testServerHealth,
                                            onClearHistory = viewModel::clearAllHistory
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // First-launch Legal Notice Gate
                    if (!settings.legalAccepted) {
                        LegalNoticeDialog(
                            onAccept = { viewModel.acceptLegal() },
                            dismissible = false
                        )
                    }

                    // Format Picker Bottom Sheet
                    val loadedState = extractionState as? ExtractionUiState.Loaded
                    if (loadedState != null) {
                        FormatPickerSheet(
                            media = loadedState.media,
                            defaultQuality = settings.defaultQuality,
                            onDismiss = viewModel::clearExtraction,
                            onDownloadFormat = { format ->
                                viewModel.startDownload(loadedState.media, format)
                                navigateTo(ROUTE_DOWNLOADS)
                            },
                            onDownloadPlaylist = { selectedItems ->
                                viewModel.startPlaylistDownloads(
                                    media = loadedState.media,
                                    selectedItems = selectedItems,
                                    preferredQuality = settings.defaultQuality
                                )
                                navigateTo(ROUTE_DOWNLOADS)
                            }
                        )
                    }

                    // Built-in Media Player & Viewer
                    activePlayerItem?.let { item ->
                        MediaPlayerDialog(
                            item = item,
                            onDismiss = viewModel::closeMediaPlayer,
                            onShare = { viewModel.shareDownloadedFile(context, item) },
                            onOpenExternally = { viewModel.openFileExternally(context, item) }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun NavIconWithBadge(
    icon: ImageVector,
    label: String,
    badgeCount: Int
) {
    if (badgeCount > 0) {
        BadgedBox(badge = { Badge { Text("$badgeCount") } }) {
            Icon(imageVector = icon, contentDescription = label)
        }
    } else {
        Icon(imageVector = icon, contentDescription = label)
    }
}
