package ie.bdtrading.boss.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import ie.bdtrading.boss.Actions
import ie.bdtrading.boss.Alarms
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.has
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.Locale

/** Runs a spoken command and keeps the result for display on the same screen. */
class CommandRunner(private val context: Context, private val scope: kotlinx.coroutines.CoroutineScope, private val say: (String) -> Unit) {
    var turn by mutableStateOf<Turn?>(null)
    var busy by mutableStateOf(false)
    fun run(text: String, after: () -> Unit = {}) {
        val t = text.trim()
        if (t.isEmpty() || busy) return
        val now = Turn(t)
        turn = now
        busy = true
        scope.launch {
            attempt({ now.error = it; say(it) }) {
                val r = Api.post("/api/command", buildJsonObject { put("text", t) })
                now.result = r
                say(spokenReply(r))
                if (r.has("reminder")) runCatching { Alarms.refresh(context) }
            }
            busy = false
            after()
        }
    }
}

/** Text-to-speech that lives as long as the screen. */
@Composable
fun rememberSpeaker(): (String) -> Unit {
    val context = LocalContext.current
    val tts = remember { mutableStateOf<TextToSpeech?>(null) }
    DisposableEffect(Unit) {
        var engine: TextToSpeech? = null
        engine = TextToSpeech(context) { status -> if (status == TextToSpeech.SUCCESS) { engine?.language = Locale.UK; tts.value = engine } }
        onDispose { engine?.stop(); engine?.shutdown(); tts.value = null }
    }
    return remember { { text: String -> tts.value?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "reply") } }
}

/**
 * Home's mic. Hold it, speak, let go: the command runs right here and the answer shows in a panel
 * above the mic. A quick tap also works: it listens until you stop talking.
 */
@Composable
fun HoldToTalkBar(onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val say = rememberSpeaker()
    val runner = remember { CommandRunner(context, scope, say) }
    var listening by remember { mutableStateOf(false) }
    var heard by remember { mutableStateOf("") }
    var hint by remember { mutableStateOf<String?>(null) }

    val recognizer = remember {
        if (SpeechRecognizer.isRecognitionAvailable(context)) SpeechRecognizer.createSpeechRecognizer(context) else null
    }
    DisposableEffect(recognizer) { onDispose { recognizer?.destroy() } }
    DisposableEffect(recognizer) {
        recognizer?.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) { hint = null }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onPartialResults(partial: Bundle?) {
                partial?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let { if (it.isNotBlank()) heard = it }
            }
            override fun onResults(results: Bundle?) {
                listening = false
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty().ifBlank { heard }
                heard = ""
                if (text.isBlank()) hint = "I didn't catch that. Hold the mic and speak." else runner.run(text, onDone)
            }
            override fun onError(error: Int) {
                listening = false
                val partial = heard
                heard = ""
                // If we already caught some words before the error, use them.
                if (partial.isNotBlank()) { runner.run(partial, onDone); return }
                hint = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "I didn't catch that. Hold the mic and speak."
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Allow the microphone for Boss Assistant in phone settings."
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech needs internet. Check the connection."
                    else -> "Speech stopped. Try again."
                }
            }
        })
        onDispose {}
    }

    fun start() {
        if (runner.busy) return
        if (recognizer == null) { Actions.toast(context, "Speech isn't available on this phone. Use the Voice Assistant tile to type."); return }
        say("") // stop any reply that's still being read out
        heard = ""; hint = null; listening = true
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IE")
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            // Don't cut the boss off mid-sentence while the button is still held.
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 4000L)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 4000L)
        runCatching { recognizer.startListening(i) }.onFailure { listening = false; hint = "Speech stopped. Try again." }
    }
    fun stop() { if (listening) runCatching { recognizer?.stopListening() } }

    val askMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        hint = if (ok) "Ready. Hold the mic and speak." else "Boss Assistant needs the microphone to hear you."
    }
    fun hasMic() = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    Column(Modifier.fillMaxWidth()) {
        // The answer panel, right above the mic.
        val turn = runner.turn
        if (turn != null) {
            Column(Modifier.fillMaxWidth().background(C.Bg).padding(horizontal = 12.dp).padding(top = 8.dp)) {
                Box(Modifier.fillMaxWidth().shadow(4.dp, RoundedCornerShape(18.dp)).clip(RoundedCornerShape(18.dp)).background(C.Card)) {
                    Column(Modifier.heightIn(max = 380.dp).verticalScroll(rememberScrollState()).padding(start = 14.dp, end = 44.dp, top = 12.dp, bottom = 12.dp)) {
                        TurnView(turn, say)
                    }
                    Box(Modifier.align(Alignment.TopEnd).padding(4.dp)) {
                        RoundIcon(Icons.Filled.Close, "Close answer", { runner.turn = null; say("") }, size = 36.dp)
                    }
                }
            }
        }

        Column(Modifier.fillMaxWidth().background(C.Card).navigationBarsPadding().padding(top = 10.dp, bottom = 8.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (listening || heard.isNotBlank()) {
                Text(heard.ifBlank { "Listening…" }, color = C.PrimaryDark, fontSize = 14.sp, maxLines = 2,
                    modifier = Modifier.padding(horizontal = 20.dp).clip(RoundedCornerShape(14.dp)).background(C.PrimaryTint).padding(horizontal = 12.dp, vertical = 6.dp))
            }
            Box(Modifier.size(64.dp).scale(if (listening) 1.15f else 1f).shadow(6.dp, CircleShape).clip(CircleShape)
                .background(if (listening) androidx.compose.ui.graphics.SolidColor(C.Red) else C.Gradient)
                .semantics { role = Role.Button; contentDescription = "Hold to speak"; onClick("Speak") { if (hasMic()) start() else askMic.launch(Manifest.permission.RECORD_AUDIO); true } }
                .pointerInput(Unit) {
                    detectTapGestures(onPress = {
                        if (!hasMic()) { askMic.launch(Manifest.permission.RECORD_AUDIO); return@detectTapGestures }
                        val pressedAt = System.currentTimeMillis()
                        start()
                        val released = tryAwaitRelease()
                        // Held: stop when let go. Quick tap: keep listening until the boss stops talking.
                        if (!released || System.currentTimeMillis() - pressedAt > 600) stop()
                    })
                }, contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.Mic, null, tint = Color.White, modifier = Modifier.size(32.dp))
            }
            Text(when {
                runner.busy -> "Working on it…"
                listening -> "Let go when you're done"
                hint != null -> hint!!
                else -> "Hold to speak"
            }, fontSize = 12.sp, color = if (hint != null && !listening) C.PrimaryDark else C.Muted, modifier = Modifier.padding(horizontal = 16.dp))
        }
    }
}
