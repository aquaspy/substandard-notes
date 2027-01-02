package com.substandardnotes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import java.util.Locale

/**
 * Regression guard for the invalid BCP 47 tags ("pt-rBR"/"zh-rCN") that made
 * LocaleListCompat drop the region so values-pt-rBR/values-zh-rCN never loaded.
 */
class MobileLocalizationTest {

    @Test
    fun `maps every supported web locale to the expected tag`() {
        val cases = mapOf(
            "pt_BR" to "pt-BR",
            "pt-BR" to "pt-BR",
            "zh_CN" to "zh-CN",
            "zh-CN" to "zh-CN",
            "de_DE" to "de",
            "de-DE" to "de",
            "es_LA" to "es",
            "es-LA" to "es",
            "es_419" to "es",
            "es-419" to "es",
            "fr_FR" to "fr",
            "fr-FR" to "fr",
            "ja_JP" to "ja",
            "ja-JP" to "ja",
            "tr_TR" to "tr",
            "tr-TR" to "tr",
            "en_US" to "en",
            "en-US" to "en",
            "en" to "en",
        )
        for ((webLocale, expected) in cases) {
            assertEquals("mapping for $webLocale", expected, MobileLocalization.mapWebLocaleToAndroidTag(webLocale))
        }
        assertEquals("en", MobileLocalization.mapWebLocaleToAndroidTag(null))
        assertEquals("en", MobileLocalization.mapWebLocaleToAndroidTag(""))
    }

    @Test
    fun `mapped tags parse as proper BCP 47 locales with the region intact`() {
        val pt = Locale.forLanguageTag(MobileLocalization.mapWebLocaleToAndroidTag("pt_BR"))
        assertEquals("pt", pt.language)
        assertEquals("BR", pt.country)
        assertEquals("pt-BR", pt.toLanguageTag())

        val zh = Locale.forLanguageTag(MobileLocalization.mapWebLocaleToAndroidTag("zh_CN"))
        assertEquals("zh", zh.language)
        assertEquals("CN", zh.country)
        assertEquals("zh-CN", zh.toLanguageTag())
    }

    @Test
    fun `every mapped tag round-trips through the BCP 47 parser unchanged`() {
        // A tag the parser cannot round-trip (like the old "pt-rBR", which
        // parses as a bogus language and loses the region) fails here.
        val webLocales = listOf(
            "pt_BR", "zh_CN", "de_DE", "es_LA", "es_419", "fr_FR", "ja_JP", "tr_TR", "en_US", "en",
        )
        for (webLocale in webLocales) {
            val tag = MobileLocalization.mapWebLocaleToAndroidTag(webLocale)
            assertEquals("tag $tag must survive BCP 47 parsing", tag, Locale.forLanguageTag(tag).toLanguageTag())
            assertFalse("tag $tag must not use resource-qualifier syntax", tag.contains("-r"))
        }
    }
}
