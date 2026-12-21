package ie.bdtrading.boss.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object C {
    val Bg = Color(0xFFF1EEFB)
    val Card = Color(0xFFFFFFFF)
    val Primary = Color(0xFF6D4AE0)
    val PrimaryDark = Color(0xFF4B2FB0)
    val PrimarySoft = Color(0xFFE4DCFF)
    val PrimaryTint = Color(0xFFEEE8FF)
    val Ink = Color(0xFF1E1B2E)
    val Muted = Color(0xFF5F5A73)
    val Line = Color(0xFFEEEAF8)
    val Green = Color(0xFF178A4C)
    val GreenDark = Color(0xFF0F6B39)
    val GreenSoft = Color(0xFFE3F6EA)
    val Blue = Color(0xFF2F5FD0)
    val BlueSoft = Color(0xFFE6EEFF)
    val Orange = Color(0xFFC2560F)
    val OrangeDark = Color(0xFF9A3A0B)
    val OrangeSoft = Color(0xFFFFEFE2)
    val Red = Color(0xFFC4262E)
    val RedDark = Color(0xFFA61E25)
    val RedSoft = Color(0xFFFDE8E8)
    val Gradient = Brush.linearGradient(listOf(Color(0xFF8A6BF2), Color(0xFF5B3CC4)))
}

private val type = Typography(
    headlineSmall = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold, color = C.Ink),
    titleLarge = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold, color = C.Ink),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = C.Ink),
    titleSmall = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = C.Ink),
    bodyLarge = TextStyle(fontSize = 15.sp, color = C.Ink, lineHeight = 21.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, color = C.Ink, lineHeight = 20.sp),
    bodySmall = TextStyle(fontSize = 12.5.sp, color = C.Muted, lineHeight = 17.sp),
    labelLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
)

@Composable
fun BossTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = lightColorScheme(
            primary = C.Primary, onPrimary = Color.White, background = C.Bg, surface = C.Card,
            onSurface = C.Ink, onBackground = C.Ink, secondaryContainer = C.PrimarySoft, onSecondaryContainer = C.PrimaryDark,
        ),
        typography = type,
        content = content,
    )
}
