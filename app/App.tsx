//import { Image, StyleSheet, View } from 'react-native'
import { WebView } from 'react-native-webview'
import React, { useState, useEffect, useRef } from 'react';
import { View, Image, StyleSheet, StatusBar } from 'react-native';

import {
  bridgeInitScript,
  createBridgeReply,
  handleWebMessage,
  WEB_ORIGIN,
} from './src/bridge/handleWebMessage';



export default function App() {
  const [isLoading, setIsLoading] = useState(true);
  // React가 표시 중인 WebView를 current에 넣는다. 응답을 보낼 때 사용한다.
  const webViewRef = useRef<WebView<object>>(null);

  useEffect(() => {
    // GIF가 충분히 재생될 시간(예: 2.5초) 동안 스플래시 유지
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, 1500);

    return () => clearTimeout(timer);
  }, []);

  // 1. 로딩 중일 때 보여줄 GIF 스플래시 화면
  if (isLoading) {
    return (
      <View style={styles.splashContainer}>
        <StatusBar hidden />
        <Image
          source={require('./assets/usagi_dance.gif')}
          style={styles.gif}
          resizeMode="contain"
        />
      </View>
    );
  }

  return (
    <WebView
      ref={webViewRef}
      source={{ uri: `${WEB_ORIGIN}/` }}
      style={{ flex: 1 }}
      // 웹이 지원 기능을 확인할 수 있도록 문서가 열릴 때 표시를 남긴다.
      injectedJavaScriptBeforeContentLoaded={bridgeInitScript}
      injectedJavaScriptBeforeContentLoadedForMainFrameOnly

      onMessage={({ nativeEvent }) => {
        // 메시지를 받으면 응답 경로를 연결한다. 햅틱은 응답이 필요 없다.
        const { data, url } = nativeEvent;
        handleWebMessage(data, url, createBridgeReply(webViewRef.current, url));
      }}
      //
      // startInLoadingState renderLoading={() => (
      //   <View style={styles.splash}>
      //     <Image
      //       source={require('./assets/usagi_dance.gif')}
      //       style={styles.logo}
      //       resizeMode="contain"
      //     />
      //   </View>
      // )}
    />
  )
}


const styles = StyleSheet.create({
  splashContainer: {
    flex: 1,
    backgroundColor: '#000000', // GIF 로딩 전 깜빡임 방지용 배경색
    justifyContent: 'center',
    alignItems: 'center',
  },
  gif: {
    // width: '100%',
    aspectRatio: 1,
  },
});
