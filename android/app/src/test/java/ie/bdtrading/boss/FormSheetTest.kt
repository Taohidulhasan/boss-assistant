package ie.bdtrading.boss

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ie.bdtrading.boss.ui.BossTheme
import ie.bdtrading.boss.ui.FormSheet
import ie.bdtrading.boss.ui.SoftButton
import ie.bdtrading.boss.ui.WhenPicker
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The pop-up form: its buttons work, and tapping the form itself doesn't close it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h900dp")
class FormSheetTest {
    @get:Rule val compose = createComposeRule()

    @Test fun buttonInsideFormWorks() {
        compose.setContent { BossTheme { var n by remember { mutableIntStateOf(0) }; Box(Modifier.fillMaxSize()) { Text("n=$n"); FormSheet("Form", {}) { SoftButton("Hit me") { n++ } } } } }
        compose.onNodeWithText("Hit me").performClick()
        compose.onNodeWithText("n=1").assertExists()
    }

    @Test fun tapOnFormDoesNotCloseIt() {
        var closed = false
        compose.setContent { BossTheme { FormSheet("Form", { closed = true }) { WhenPicker(null, allowNone = true) {} } } }
        compose.onNodeWithText("Form").performClick()
        compose.onNodeWithText("No due date").performClick()
        assertFalse(closed)
    }
}
