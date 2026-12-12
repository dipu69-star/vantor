pluginManagement {
  repositories {
    google {
      content {
        includeGroupByRegex("com\\.android.*")
        includeGroupByRegex("com\\.google.*")
        includeGroupByRegex("androidx.*")
      }
    }
    mavenCentral()
    gradlePluginPortal()
  }
}

plugins { id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0" }

dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories {
    google()
    mavenCentral()
  }
}

rootProject.name = "SaveIt"

include(":app")


gradle.buildFinished {
    val f = failure
    if (f != null) {
        var msg = f.message ?: f.toString()
        var cause = f.cause
        while (cause != null) { msg += " | CAUSE: " + (cause.message ?: cause.toString()); cause = cause.cause }
        println("::error title=SaveItBuild::" + msg.replace("\n", " ").take(900))
    }
}
