package ie.bdtrading.boss.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

val CardShape = RoundedCornerShape(20.dp)

@Composable
fun Screen(title: String, onBack: (() -> Unit)?, onRefresh: (() -> Unit)? = null, content: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit) {
    Column(Modifier.fillMaxSize().background(C.Bg).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) {
                RoundIcon(Icons.AutoMirrored.Filled.ArrowBack, "Back", onBack)
                Spacer(Modifier.width(12.dp))
            }
            Text(title, style = androidx.compose.material3.MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (onRefresh != null) RoundIcon(Icons.Filled.Refresh, "Refresh", onRefresh)
        }
        Box(Modifier.fillMaxSize()) { content() }
    }
}

@Composable
fun RoundIcon(icon: ImageVector, label: String, onClick: () -> Unit, bg: Color = C.Card, tint: Color = C.Ink, size: Dp = 44.dp) {
    IconButton(onClick = onClick, modifier = Modifier.size(size).clip(CircleShape).background(bg)) {
        Icon(icon, contentDescription = label, tint = tint)
    }
}

@Composable
fun WhiteCard(modifier: Modifier = Modifier, highlight: Boolean = false, borderColor: Color = C.Primary, onClick: (() -> Unit)? = null, content: @Composable () -> Unit) {
    var m = modifier.fillMaxWidth().clip(CardShape).background(C.Card)
    if (highlight) m = m.border(2.dp, borderColor, CardShape)
    if (onClick != null) m = m.clickable(role = Role.Button, onClick = onClick)
    Box(m.padding(14.dp)) { content() }
}

@Composable
fun PrimaryButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, busy: Boolean = false, onClick: () -> Unit) {
    Box(
        modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(24.dp))
            .background(if (enabled) C.Gradient else androidx.compose.ui.graphics.SolidColor(C.PrimarySoft))
            .clickable(enabled = enabled && !busy, role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(22.dp), color = Color.White, strokeWidth = 2.5.dp)
        else Text(text, color = if (enabled) Color.White else C.PrimaryDark, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, textAlign = TextAlign.Center)
    }
}

@Composable
fun SoftButton(text: String, modifier: Modifier = Modifier, bg: Color = C.PrimarySoft, fg: Color = C.PrimaryDark, icon: ImageVector? = null, enabled: Boolean = true, onClick: () -> Unit) {
    Row(
        modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(22.dp)).background(bg)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) { Icon(icon, null, tint = fg, modifier = Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)) }
        Text(text, color = fg, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1)
    }
}

@Composable
fun TextAction(text: String, color: Color = C.PrimaryDark, onClick: () -> Unit) {
    Text(text, color = color, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 4.dp, vertical = 10.dp))
}

@Composable
fun FilterChips(options: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        options.forEachIndexed { i, label ->
            val on = i == selected
            Text(label, color = if (on) Color.White else C.Ink, fontSize = 14.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1,
                modifier = Modifier.clip(RoundedCornerShape(18.dp)).background(if (on) C.Primary else C.Card)
                    .clickable(role = Role.Tab) { onSelect(i) }.padding(horizontal = 14.dp, vertical = 9.dp))
        }
    }
}

@Composable
fun Pill(text: String, fg: Color, bg: Color) {
    Text(text, color = fg, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
        modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(bg).padding(horizontal = 9.dp, vertical = 4.dp))
}

@Composable
fun Avatar(name: String, fg: Color = C.Primary, bg: Color = C.PrimaryTint, size: Dp = 40.dp) {
    Box(Modifier.size(size).clip(CircleShape).background(bg), contentAlignment = Alignment.Center) {
        Text(name.trim().firstOrNull()?.uppercase() ?: "?", color = fg, fontWeight = FontWeight.Bold, fontSize = 16.sp)
    }
}

@Composable
fun IconBox(icon: ImageVector, fg: Color, bg: Color, size: Dp = 40.dp) {
    Box(Modifier.size(size).clip(RoundedCornerShape(12.dp)).background(bg), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = fg, modifier = Modifier.size(20.dp))
    }
}

@Composable
fun Badge(count: Int, bg: Color = C.Primary) {
    if (count <= 0) return
    Box(Modifier.heightIn(min = 22.dp).clip(RoundedCornerShape(11.dp)).background(bg).padding(horizontal = 7.dp, vertical = 2.dp), contentAlignment = Alignment.Center) {
        Text(if (count > 99) "99+" else count.toString(), color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun Loading() {
    Box(Modifier.fillMaxSize().padding(40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = C.Primary) }
}

@Composable
fun Message(text: String, actionLabel: String? = null, onAction: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Mascot(Modifier.size(84.dp))
        Text(text, style = androidx.compose.material3.MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center, color = C.Muted)
        if (actionLabel != null && onAction != null) SoftButton(actionLabel, onClick = onAction)
    }
}

@Composable
fun ErrorLine(text: String?) {
    if (text.isNullOrBlank()) return
    Text(text, color = C.RedDark, fontSize = 13.sp, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(C.RedSoft).padding(12.dp))
}

val ListPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 110.dp)

@Composable
fun ButtonRow(content: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), content = content)
}

/** The purple helper character, drawn so it needs no image files. */
@Composable
fun Mascot(modifier: Modifier = Modifier, body: Color = Color(0xFF7B57EA), antenna: Color = C.Primary, mouthOpen: Boolean = false) {
    Canvas(modifier) {
        val w = size.width; val h = size.height
        val u = minOf(w / 96f, h / 104f)
        val ox = (w - 96f * u) / 2f; val oy = (h - 104f * u) / 2f
        fun p(x: Float, y: Float) = Offset(ox + x * u, oy + y * u)
        drawLine(antenna, p(48f, 6f), p(48f, 20f), strokeWidth = 3f * u, cap = StrokeCap.Round)
        drawCircle(antenna, 5f * u, p(48f, 6f))
        drawRoundRect(body, topLeft = p(14f, 18f), size = Size(68f * u, 80f * u), cornerRadius = androidx.compose.ui.geometry.CornerRadius(34f * u))
        drawOval(Color.White, topLeft = p(24f, 33f), size = Size(20f * u, 22f * u))
        drawOval(Color.White, topLeft = p(50f, 33f), size = Size(20f * u, 22f * u))
        drawCircle(C.Ink, 5f * u, p(36f, 46f)); drawCircle(C.Ink, 5f * u, p(62f, 46f))
        drawCircle(Color.White, 1.6f * u, p(38f, 44f)); drawCircle(Color.White, 1.6f * u, p(64f, 44f))
        if (mouthOpen) drawOval(C.Ink, topLeft = p(41f, 62f), size = Size(14f * u, 12f * u))
        else {
            val path = Path().apply { moveTo(p(38f, 64f).x, p(38f, 64f).y); quadraticBezierTo(p(48f, 74f).x, p(48f, 74f).y, p(58f, 64f).x, p(58f, 64f).y) }
            drawPath(path, C.Ink, style = Stroke(width = 3f * u, cap = StrokeCap.Round))
        }
    }
}

// ---------- formatting ----------
private val zone: ZoneId = ZoneId.of("Europe/Dublin")
fun euro(v: Double): String = NumberFormat.getCurrencyInstance(Locale("en", "IE")).apply { maximumFractionDigits = if (v >= 1000) 0 else 2 }.format(v)
fun parseInstant(s: String): Instant? = runCatching { Instant.parse(s) }.getOrNull()
    ?: runCatching { Instant.parse(s.replace(" ", "T") + "Z") }.getOrNull()
fun timeOf(s: String): String = parseInstant(s)?.atZone(zone)?.format(DateTimeFormatter.ofPattern("HH:mm")) ?: ""
fun whenOf(s: String): String {
    val t = parseInstant(s)?.atZone(zone) ?: return ""
    val today = LocalDate.now(zone)
    return when (t.toLocalDate()) {
        today -> "Today " + t.format(DateTimeFormatter.ofPattern("HH:mm"))
        today.minusDays(1) -> "Yesterday " + t.format(DateTimeFormatter.ofPattern("HH:mm"))
        today.plusDays(1) -> "Tomorrow " + t.format(DateTimeFormatter.ofPattern("HH:mm"))
        else -> t.format(DateTimeFormatter.ofPattern("d MMM HH:mm", Locale.UK))
    }
}
fun dayOf(s: String): String = parseInstant(s)?.atZone(zone)?.format(DateTimeFormatter.ofPattern("d MMM", Locale.UK)) ?: s.take(10)
fun localNow(): java.time.ZonedDateTime = java.time.ZonedDateTime.now(zone)

@Composable
fun VSpace(h: Dp) = Spacer(Modifier.height(h))

/**
 * A form that slides up from the bottom, drawn inside the screen (not a separate window),
 * so typing in it behaves exactly like typing anywhere else in the app.
 */
@Composable
fun FormSheet(title: String, onDismiss: () -> Unit, content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    androidx.activity.compose.BackHandler(onBack = onDismiss)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        // Dimmed background behind the form; tapping it closes the form.
        Box(Modifier.fillMaxSize().background(Color(0x66000000)).clickable(interactionSource = null, indication = null, onClick = onDismiss))
        Column(
            Modifier.fillMaxWidth()
                // Taps on the form itself must not fall through to the dimmed background (which closes it).
                .pointerInput(Unit) { detectTapGestures { } }
                .background(C.Card, RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(title, style = androidx.compose.material3.MaterialTheme.typography.titleLarge)
            content()
        }
    }
}
