package ie.bdtrading.boss.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.Store
import kotlinx.coroutines.launch

@Composable
fun SetupScreen(onDone: () -> Unit) {
    var server by remember { mutableStateOf(Store.serverUrl.ifBlank { "http://100.108.178.36:3000" }) }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(
        Modifier.fillMaxSize().background(C.Bg).statusBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        VSpace(24.dp)
        Mascot(Modifier.size(140.dp))
        Text("Boss Assistant", style = androidx.compose.material3.MaterialTheme.typography.headlineSmall)
        Text("Connect to the assistant on the office PC. With the Tailscale app switched on, use http://100.108.178.36:3000 (works anywhere). On the office Wi-Fi you can also use http://192.168.1.12:3000.",
            style = androidx.compose.material3.MaterialTheme.typography.bodyMedium, color = C.Muted, textAlign = TextAlign.Center)
        OutlinedTextField(server, { server = it }, label = { Text("Server address") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next))
        OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done))
        ErrorLine(error)
        PrimaryButton("Connect", Modifier.fillMaxWidth(), enabled = server.isNotBlank() && password.isNotBlank(), busy = busy) {
            busy = true; error = null
            scope.launch {
                val ok = attempt({ error = it }) {
                    val token = Api.login(server, password)
                    Store.serverUrl = server
                    Store.token = token
                }
                busy = false
                if (ok) onDone()
            }
        }
    }
}
