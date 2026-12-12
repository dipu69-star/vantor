package com.example.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.model.AppLanguage
import com.example.model.QualityPreference
import com.example.model.ThemeMode
import com.example.model.UserSettings
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "saveit_settings")

class SettingsDataStore(private val context: Context) {

    private object Keys {
        val THEME_MODE = stringPreferencesKey("theme_mode")
        val LANGUAGE = stringPreferencesKey("language")
        val DEFAULT_QUALITY = stringPreferencesKey("default_quality")
        val PARALLEL_DOWNLOADS = intPreferencesKey("parallel_downloads")
        val BACKEND_SERVER_URL = stringPreferencesKey("backend_server_url")
        val ONBOARDING_COMPLETED = booleanPreferencesKey("onboarding_completed")
        val LEGAL_ACCEPTED = booleanPreferencesKey("legal_accepted")
    }

    val settingsFlow: Flow<UserSettings> = context.dataStore.data.map { prefs ->
        UserSettings(
            themeMode = prefs[Keys.THEME_MODE]?.let { runCatching { ThemeMode.valueOf(it) }.getOrNull() }
                ?: ThemeMode.DARK,
            language = prefs[Keys.LANGUAGE]?.let { runCatching { AppLanguage.valueOf(it) }.getOrNull() }
                ?: AppLanguage.EN,
            defaultQuality = prefs[Keys.DEFAULT_QUALITY]?.let { runCatching { QualityPreference.valueOf(it) }.getOrNull() }
                ?: QualityPreference.Q1080P,
            parallelDownloads = (prefs[Keys.PARALLEL_DOWNLOADS] ?: 3).coerceIn(1, 5),
            backendServerUrl = prefs[Keys.BACKEND_SERVER_URL].orEmpty(),
            onboardingCompleted = prefs[Keys.ONBOARDING_COMPLETED] ?: false,
            legalAccepted = prefs[Keys.LEGAL_ACCEPTED] ?: false
        )
    }

    suspend fun setThemeMode(mode: ThemeMode) {
        context.dataStore.edit { it[Keys.THEME_MODE] = mode.name }
    }

    suspend fun setLanguage(language: AppLanguage) {
        context.dataStore.edit { it[Keys.LANGUAGE] = language.name }
    }

    suspend fun setDefaultQuality(quality: QualityPreference) {
        context.dataStore.edit { it[Keys.DEFAULT_QUALITY] = quality.name }
    }

    suspend fun setParallelDownloads(count: Int) {
        context.dataStore.edit { it[Keys.PARALLEL_DOWNLOADS] = count.coerceIn(1, 5) }
    }

    suspend fun setBackendServerUrl(url: String) {
        context.dataStore.edit { it[Keys.BACKEND_SERVER_URL] = url.trim() }
    }

    suspend fun completeOnboarding() {
        context.dataStore.edit { it[Keys.ONBOARDING_COMPLETED] = true }
    }

    suspend fun acceptLegal() {
        context.dataStore.edit { it[Keys.LEGAL_ACCEPTED] = true }
    }
}
