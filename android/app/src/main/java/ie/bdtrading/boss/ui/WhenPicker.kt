package ie.bdtrading.boss.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Quick choices for "when", plus the phone's own date and time pickers. */
@Composable
fun WhenPicker(value: ZonedDateTime?, allowNone: Boolean, onChange: (ZonedDateTime?) -> Unit) {
    val context = LocalContext.current
    val now = localNow().withSecond(0).withNano(0)
    val tonight = now.withHour(18).withMinute(0).let { if (it.isAfter(now)) it else it.plusDays(1) }
    val tomorrow9 = now.plusDays(1).withHour(9).withMinute(0)
    val quick = buildList<Pair<String, ZonedDateTime?>> {
        if (allowNone) add("No date" to null)
        add("In 1 hour" to now.plusHours(1))
        add((if (tonight.toLocalDate() == now.toLocalDate()) "Today 18:00" else "Tomorrow 18:00") to tonight)
        add("Tomorrow 09:00" to tomorrow9)
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            val sel = quick.indexOfFirst { it.second == value }.let { if (it < 0) quick.size else it }
            FilterChips(quick.map { it.first } + "Pick…", sel) { i ->
                if (i < quick.size) onChange(quick[i].second)
                else {
                    val start = value ?: now.plusHours(1)
                    DatePickerDialog(context, { _, y, m, d ->
                        TimePickerDialog(context, { _, h, min ->
                            onChange(start.withYear(y).withMonth(m + 1).withDayOfMonth(d).withHour(h).withMinute(min))
                        }, start.hour, start.minute, true).show()
                    }, start.year, start.monthValue - 1, start.dayOfMonth).show()
                }
            }
        }
        Text(
            if (value == null) "No due date" else value.format(DateTimeFormatter.ofPattern("EEEE d MMMM, HH:mm", Locale.UK)),
            style = androidx.compose.material3.MaterialTheme.typography.bodySmall,
        )
    }
}

/** "2026-12-21T14:30" in Irish time, the format the server expects for local times. */
fun localStamp(t: ZonedDateTime): String = t.format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm"))
