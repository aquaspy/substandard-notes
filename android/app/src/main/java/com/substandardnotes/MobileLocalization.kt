package com.substandardnotes

/**
 * Maps the web app's locale identifiers to BCP 47 language tags for
 * AppCompatDelegate.setApplicationLocales / LocaleListCompat.forLanguageTags.
 *
 * The tags must be real BCP 47 ("pt-BR", "zh-CN"). Android resource directory
 * qualifiers ("pt-rBR", "zh-rCN") are NOT valid language tags: the BCP 47
 * parser discards the malformed subtag, the region is lost, and the native
 * strings in values-pt-rBR / values-zh-rCN never load (every dialog falls
 * back to English).
 */
object MobileLocalization {

    /** Maps a web locale (e.g. "pt_BR", "pt-BR", "de_DE") to a BCP 47 tag. */
    fun mapWebLocaleToAndroidTag(locale: String?): String {
        if (locale.isNullOrEmpty()) {
            return "en"
        }
        return when (locale) {
            "pt_BR", "pt-BR" -> "pt-BR"
            "zh_CN", "zh-CN" -> "zh-CN"
            "de_DE", "de-DE" -> "de"
            "es_LA", "es-LA", "es_419", "es-419" -> "es"
            "fr_FR", "fr-FR" -> "fr"
            "ja_JP", "ja-JP" -> "ja"
            "tr_TR", "tr-TR" -> "tr"
            "en_US", "en-US", "en" -> "en"
            else -> locale.replace('_', '-')
        }
    }
}
