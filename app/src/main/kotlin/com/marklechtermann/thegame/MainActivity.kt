package com.marklechtermann.thegame

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher
import java.io.IOException
import java.util.Locale

/**
 * Shows the game, which is a web page inside the app (assets/www), full screen in a WebView.
 * The app needs no internet permission: every request is answered from the assets.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var tts: TextToSpeech? = null

    @Volatile
    private var canSpeak = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.textZoom = 100 // The layout must not change with the system font size.
            settings.setSupportZoom(false)
            settings.allowFileAccess = false
            addJavascriptInterface(Bridge(), "Android")
            webViewClient = AssetClient()
        }
        val frame = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(web)
        }
        setContentView(frame)
        keepClearOfCutout(frame)
        hideSystemBars()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { goBack() }
        }

        tts = TextToSpeech(applicationContext) { status ->
            val engine = tts
            if (status == TextToSpeech.SUCCESS && engine != null) {
                canSpeak = engine.setLanguage(Locale.GERMAN) >= TextToSpeech.LANG_AVAILABLE
                engine.setSpeechRate(1.1f)
                engine.setPitch(0.85f)
            }
        }
        web.loadUrl("https://$HOST/index.html")
    }

    /** Back first closes menus in the game. Only on the title screen it leaves the app. */
    private fun goBack() {
        web.evaluateJavascript("!!(window.game && window.game.back())") { if (it != "true") finish() }
    }

    // Android 12 and older. Newer versions use the callback registered in onCreate.
    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used on Android 12 and older")
    @Suppress("DEPRECATION")
    override fun onBackPressed() = goBack()

    private fun keepClearOfCutout(view: View) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        }
        view.setOnApplyWindowInsetsListener { v, insets ->
            val cut = insets.getInsets(WindowInsets.Type.displayCutout())
            v.setPadding(cut.left, 0, cut.right, 0)
            insets
        }
    }

    private fun hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.apply {
                hide(WindowInsets.Type.systemBars())
                systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    override fun onPause() {
        web.evaluateJavascript("window.game && window.game.suspend()", null)
        web.onPause()
        tts?.stop()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onDestroy() {
        tts?.shutdown()
        web.destroy()
        super.onDestroy()
    }

    inner class Bridge {
        @JavascriptInterface
        fun speak(text: String) {
            val engine = tts ?: return
            if (canSpeak && !engine.isSpeaking) engine.speak(text, TextToSpeech.QUEUE_ADD, null, "game")
        }
    }

    private inner class AssetClient : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val path = request.url.path.orEmpty().trimStart('/')
            val type = TYPES[path.substringAfterLast('.')]
            if (request.url.host == HOST && type != null) {
                try {
                    return WebResourceResponse(type, "utf-8", assets.open("www/$path"))
                } catch (_: IOException) {
                    // Falls through to the 404 below.
                }
            }
            return WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), "".byteInputStream())
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate() // The system took the memory back: start at the title again.
            return true
        }
    }

    private companion object {
        const val HOST = "the-game.invalid"
        val TYPES = mapOf(
            "html" to "text/html",
            "js" to "text/javascript",
            "css" to "text/css",
            "webp" to "image/webp",
            "mp3" to "audio/mpeg",
            "mesh" to "application/octet-stream",
        )
    }
}
