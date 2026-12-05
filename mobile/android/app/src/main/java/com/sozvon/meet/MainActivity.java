package com.sozvon.meet;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 通话期间保持屏幕常亮，避免会议中自动锁屏。
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Capacitor 默认会把非本地域名的链接交给系统浏览器打开。
        // 这里保留它对本地 assets 的拦截能力，但允许所有 http/https 导航
        // 直接在当前 WebView 内完成，从而支持用户输入任意会议服务器地址。
        getBridge().getWebView().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) {
                    return super.shouldOverrideUrlLoading(view, request);
                }
                return false;
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
                    return super.shouldOverrideUrlLoading(view, url);
                }
                return false;
            }
        });
    }
}
