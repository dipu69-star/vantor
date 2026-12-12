package com.example.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import android.content.Context
import com.example.model.DownloadStatus
import com.example.model.MediaCategory
import com.example.model.PlatformSource
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "downloads")
data class DownloadEntity(
    @PrimaryKey val id: String,
    val sourceUrl: String,
    val downloadUrl: String,
    val title: String,
    val fileName: String,
    val thumbnailUrl: String?,
    val platform: String,
    val formatLabel: String,
    val ext: String,
    val mimeType: String,
    val category: String,
    val status: String,
    val downloadedBytes: Long,
    val totalBytes: Long,
    val speedBytesPerSec: Long,
    val localFilePath: String?,
    val partialFilePath: String?,
    val supportsRange: Boolean,
    val errorMessage: String?,
    val createdAt: Long,
    val updatedAt: Long
) {
    val statusEnum: DownloadStatus
        get() = runCatching { DownloadStatus.valueOf(status) }.getOrDefault(DownloadStatus.QUEUED)

    val categoryEnum: MediaCategory
        get() = runCatching { MediaCategory.valueOf(category) }.getOrDefault(MediaCategory.OTHER)

    val platformEnum: PlatformSource
        get() = runCatching { PlatformSource.valueOf(platform) }.getOrDefault(PlatformSource.DIRECT)

    val progressFraction: Float
        get() = when {
            statusEnum == DownloadStatus.COMPLETED -> 1f
            totalBytes > 0L -> (downloadedBytes.toFloat() / totalBytes.toFloat()).coerceIn(0f, 1f)
            else -> 0f
        }
}

@Dao
interface DownloadDao {
    @Query("SELECT * FROM downloads ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<DownloadEntity>>

    @Query("SELECT * FROM downloads WHERE id = :id LIMIT 1")
    suspend fun getById(id: String): DownloadEntity?

    @Query("SELECT * FROM downloads WHERE status = 'QUEUED' ORDER BY createdAt ASC")
    suspend fun getQueued(): List<DownloadEntity>

    @Query("SELECT * FROM downloads WHERE status = 'DOWNLOADING'")
    suspend fun getActive(): List<DownloadEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: DownloadEntity)

    @Query(
        "UPDATE downloads SET status = :status, downloadedBytes = :downloadedBytes, totalBytes = :totalBytes, speedBytesPerSec = :speed, updatedAt = :updatedAt WHERE id = :id"
    )
    suspend fun updateProgress(
        id: String,
        status: String,
        downloadedBytes: Long,
        totalBytes: Long,
        speed: Long,
        updatedAt: Long
    )

    @Query(
        "UPDATE downloads SET status = :status, errorMessage = :errorMessage, speedBytesPerSec = 0, updatedAt = :updatedAt WHERE id = :id"
    )
    suspend fun updateStatus(
        id: String,
        status: String,
        errorMessage: String?,
        updatedAt: Long
    )

    @Query(
        "UPDATE downloads SET status = 'COMPLETED', downloadedBytes = :totalBytes, totalBytes = :totalBytes, speedBytesPerSec = 0, localFilePath = :localPath, partialFilePath = NULL, errorMessage = NULL, updatedAt = :updatedAt WHERE id = :id"
    )
    suspend fun markCompleted(
        id: String,
        totalBytes: Long,
        localPath: String,
        updatedAt: Long
    )

    @Query("DELETE FROM downloads WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM downloads")
    suspend fun deleteAll()
}

@Database(entities = [DownloadEntity::class], version = 1, exportSchema = false)
abstract class SaveItDatabase : RoomDatabase() {
    abstract fun downloadDao(): DownloadDao

    companion object {
        @Volatile
        private var INSTANCE: SaveItDatabase? = null

        fun getInstance(context: Context): SaveItDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    SaveItDatabase::class.java,
                    "saveit_downloads.db"
                ).build().also { INSTANCE = it }
            }
        }
    }
}
