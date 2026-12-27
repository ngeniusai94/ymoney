import React, { useEffect, useRef, useState } from 'react'
import { Image, StatusBar, StyleSheet, View } from 'react-native'
import { WebView } from 'react-native-webview'

import {
  bridgeInitScript,
  createBridgeReply,
  handleWebMessage,
  WEB_ORIGIN,
} from './src/bridge/handleWebMessage'

export default function App() {
  const [showSplash, setShowSplash] = useState(true)
  // 같은 WebView에 카카오·푸시 결과를 돌려주기 위한 참조다.
  const webViewRef = useRef<WebView<object>>(null)

  useEffect(() => {
    // 웹의 WEB_READY 연결 전까지는 1.5초 후 스플래시를 숨기는 임시 동작이다.
    const timer = setTimeout(() => setShowSplash(false), 1500)
    return () => clearTimeout(timer)
  }, [])

  // 스플래시는 WebView 위에만 올린다. WebView는 처음부터 계속 실행된다.
  let splash = null
  if (showSplash) {
    splash = (
      <View style={styles.splash}>
        <Image
          source={require('./assets/receipt_scan_splash.gif')}
          style={styles.splashImage}
          resizeMode="contain"
        />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <StatusBar hidden={showSplash} />

      {/* WebView를 처음부터 띄워 GIF가 보이는 동안 웹 로딩도 시작한다. */}
      <WebView
        ref={webViewRef}
        source={{ uri: `${WEB_ORIGIN}/` }}
        style={styles.webView}
        injectedJavaScriptBeforeContentLoaded={bridgeInitScript}
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly
        onMessage={({ nativeEvent }) => {
          const { data, url } = nativeEvent
          // 현재 브릿지 기능을 처리하고, 향후 웹의 WEB_READY가 오면 GIF를 숨긴다.
          handleWebMessage(
            data,
            url,
            createBridgeReply(webViewRef.current, url),
            () => setShowSplash(false),
          )
        }}
      />

      {splash}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  webView: { flex: 1 },
  splash: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#FFFFFF',
  },
  splashImage: { width: '100%', height: '100%' },
})
