package es.spikebeat.arcade;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import java.io.*;

public class GameActivity extends Activity {
    private static final String PAGE = "https://appassets.androidplatform.net/index.html";
    private WebView game;
    private ValueCallback<Uri[]> chooser;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        game = new WebView(this);
        game.setBackgroundColor(0xff090a18);
        setContentView(game);
        WebSettings settings = game.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setBlockNetworkLoads(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportMultipleWindows(false);
        game.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest request){
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest request){
                if(PAGE.equals(request.getUrl().toString())){
                    try {
                        return new WebResourceResponse("text/html","UTF-8",getAssets().open("index.html"));
                    } catch(IOException ex){return null;}
                }
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        game.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,FileChooserParams params){
                if(chooser!=null)chooser.onReceiveValue(null);
                chooser=callback;
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("audio/*");
                i.putExtra(Intent.EXTRA_LOCAL_ONLY,true);
                try {startActivityForResult(i,42);}
                catch(android.content.ActivityNotFoundException ex){chooser.onReceiveValue(null);chooser=null;}
                return true;
            }
        });
        game.loadUrl(PAGE);
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==42 && chooser!=null){
            Uri uri=result==RESULT_OK && data!=null ? data.getData():null;
            chooser.onReceiveValue(uri!=null && "content".equals(uri.getScheme())?new Uri[]{uri}:null);
            chooser=null;
        }
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        if(focus) getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_FULLSCREEN);
    }
    @Override protected void onPause(){
        game.evaluateJavascript("window.dispatchEvent(new Event('spikepause'))",null);
        game.onPause();
        super.onPause();
    }
    @Override protected void onResume(){super.onResume();game.onResume();}
    @Override public void onBackPressed(){
        game.evaluateJavascript("(function(){if(document.querySelector('.game')){window.dispatchEvent(new Event('spikepause'));return true}if(document.querySelector('.shade')){var close=document.querySelector('[aria-label=Cerrar],.summary>button:last-child');if(close)close.click();return true}return false})()",new ValueCallback<String>(){
            @Override public void onReceiveValue(String v){if(!"true".equals(v))finish();}
        });
    }
    @Override protected void onDestroy(){
        if(chooser!=null)chooser.onReceiveValue(null);
        game.destroy();
        super.onDestroy();
    }
}
