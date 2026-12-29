import * as LocalAuthentication from 'expo-local-authentication';
import * as Linking from 'expo-linking';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar, setStatusBarStyle } from 'expo-status-bar';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { APP_SCHEME, RELOCK_AFTER_MS, START_PATH, USER_AGENT_SUFFIX, WEB_URL } from './config';
import { IN_WEBVIEW_SCHEMES, SYSTEM_SCHEMES, deepLinkToWebUrl, isPortalUrl, isSignedInArea } from './links';
import { setMedicineReminders, type RemindersStatus } from './medicine-reminders';
import { isOpenSettingsMessage, parseMedicineRemindersMessage } from './medicine-reminders-message';
import { notificationUrlAtLaunch, onNotificationTapped } from './notifications';
import { setPush, type PushStatus } from './push';
import { parsePushMessage } from './push-message';
import { saveAndShareFile } from './save-file';
import { parseSaveFileMessage } from './save-file-message';
import { isDarkStrip, parseBottomBarMessage, parseStatusBarMessage } from './status-bar-message';
import { StatusScreen } from './StatusScreen';
import { strings } from './strings';
import { isWhoopReturnLink, isWhoopSignInUrl, whoopReturnUrl } from './whoop-auth';

void SplashScreen.preventAutoHideAsync();

const BACKGROUND = '#ffffff';

/**
 * iPhone: the page runs edge-to-edge under the home bar, so content scrolls under it instead of stopping
 * above a separate strip; the page keeps its input bars, sheets and menu clear of it. Android keeps the
 * bottom edge, painted in the page's bottom colour.
 */
const BOTTOM_EDGES = Platform.OS === 'ios' ? ([] as const) : (['bottom'] as const);

/** Hosts whose links should open the matching native app (Maps, Waze, WhatsApp) rather than a browser sheet. */
const APP_LINK_HOSTS = ['maps.apple.com', 'waze.com', 'wa.me', 'api.whatsapp.com'];

/** The web portal hides itself behind a pre-launch PIN on ceenaix.com; the app is an approved client. */
const BOOTSTRAP_SCRIPT = `
(function () {
  try { sessionStorage.setItem('ceenaix_preview_access_v1', '1'); } catch (e) {}
  window.CeenAiXApp = { platform: ${JSON.stringify(Platform.OS)}, medicineReminders: true, push: true };
  // iOS zooms into any focused input under 16px and stays zoomed; pinning the scale stops that (pinch-zoom still works).
  document.addEventListener('DOMContentLoaded', function () {
    var meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'viewport');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover');
  });
})();
true;
`;

/** iOS reports these when a navigation is cancelled on purpose; they are not connection failures. */
/** Asks the portal to send both strip colours again (see src/lib/app-status-bar.ts), so a colour sent while the app was still starting is not lost. */
const RESEND_BARS_SCRIPT = `try { window.dispatchEvent(new Event('ceenaix:resend-bars')); } catch (e) {} true;`;

/** Tells the page whether this phone may ring, and at how many times of day (see src/lib/phone-reminders.ts). */
const remindersStatusScript = (status: RemindersStatus) =>
  `try { window.dispatchEvent(new CustomEvent('ceenaix:medicine-reminders-status', { detail: ${JSON.stringify(status)} })); } catch (e) {} true;`;

/** Tells the page whether this phone may show push notifications, and its address (see src/lib/phone-push.ts). */
const pushStatusScript = (status: PushStatus) =>
  `try { window.dispatchEvent(new CustomEvent('ceenaix:push-status', { detail: ${JSON.stringify(status)} })); } catch (e) {} true;`;

const IGNORED_ERROR_CODES = new Set([-999, 102]);

function openOutside(url: string): void {
  if (SYSTEM_SCHEMES.some((scheme) => url.startsWith(scheme))) {
    void Linking.openURL(url).catch(() => undefined);
    return;
  }
  let host = '';
  let pathname = '';
  try {
    ({ host, pathname } = new URL(url));
  } catch {
    return;
  }
  const isGoogleMaps = /(^|\.)google\.[a-z.]+$/.test(host) && pathname.startsWith('/maps');
  if (isGoogleMaps || APP_LINK_HOSTS.some((appHost) => host === appHost || host.endsWith(`.${appHost}`))) {
    void Linking.openURL(url).catch(() => undefined);
    return;
  }
  void WebBrowser.openBrowserAsync(url).catch(() => undefined);
}

export function App(): React.ReactElement | null {
  // v14 typings default the generic to `undefined`, which collapses the props to `never`.
  const webRef = useRef<WebView<object>>(null);
  const [startUrl, setStartUrl] = useState<string | null>(null);
  const [webKey, setWebKey] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [locked, setLocked] = useState(false);
  const [covered, setCovered] = useState(false);
  // Colour of the strip behind the clock; the portal dims it while a sheet or the menu is open (QA-102).
  const [topInsetColor, setTopInsetColor] = useState(BACKGROUND);
  // Colour of the strip behind the home bar; the portal sends the colour at the bottom of the page.
  const [bottomInsetColor, setBottomInsetColor] = useState(BACKGROUND);
  const currentUrl = useRef('');
  const canGoBack = useRef(false);
  const backgroundedAt = useRef<number | null>(null);
  const splashHidden = useRef(false);
  const lastWhoopReturn = useRef<string | null>(null);

  const hideSplash = useCallback(() => {
    if (splashHidden.current) return;
    splashHidden.current = true;
    void SplashScreen.hideAsync();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Linking.getInitialURL().then((url) => {
      if (!cancelled) setStartUrl(notificationUrlAtLaunch() ?? deepLinkToWebUrl(url) ?? `${WEB_URL}${START_PATH}`);
    });
    const timeout = setTimeout(hideSplash, 10_000);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [hideSplash]);

  /** Opens a ceenaix:// link on the same path of the portal, inside the signed-in web view. */
  const openDeepLink = useCallback((url: string) => {
    const target = deepLinkToWebUrl(url);
    if (!target) return;
    // QA-647: Android reports WHOOP's return twice (the link and the closing sign-in sheet); a code works once.
    if (isWhoopReturnLink(url, APP_SCHEME)) {
      if (lastWhoopReturn.current === url) return;
      lastWhoopReturn.current = url;
    }
    webRef.current?.injectJavaScript(`window.location.assign(${JSON.stringify(target)}); true;`);
  }, []);

  useEffect(() => {
    const subscription = Linking.addEventListener('url', ({ url }) => openDeepLink(url));
    return () => subscription.remove();
  }, [openDeepLink]);

  /** QA-647: WHOOP sign-in opens in a sheet that closes itself when WHOOP's return page hands back to the app. */
  const openWhoopSignIn = useCallback(
    (url: string) => {
      void WebBrowser.openAuthSessionAsync(url, whoopReturnUrl(APP_SCHEME))
        .then((result) => {
          if (result.type === 'success') openDeepLink(result.url);
        })
        .catch(() => undefined);
    },
    [openDeepLink],
  );

  useEffect(
    () =>
      onNotificationTapped((url) => {
        webRef.current?.injectJavaScript(`window.location.assign(${JSON.stringify(url)}); true;`);
      }),
    []
  );

  const unlock = useCallback(async () => {
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: strings.unlockPrompt });
    if (result.success) setLocked(false);
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgroundedAt.current = Date.now();
      if (state !== 'active') {
        setCovered(true);
        return;
      }
      setCovered(false);
      const since = backgroundedAt.current;
      backgroundedAt.current = null;
      if (since === null || Date.now() - since < RELOCK_AFTER_MS || !isSignedInArea(currentUrl.current)) return;
      void (async () => {
        const available = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
        if (!available) return;
        setLocked(true);
        await unlock();
      })();
    });
    return () => subscription.remove();
  }, [unlock]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!canGoBack.current) return false;
      webRef.current?.goBack();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const onShouldStartLoadWithRequest = useCallback((request: ShouldStartLoadRequest) => {
    const { url } = request;
    if (IN_WEBVIEW_SCHEMES.some((scheme) => url.startsWith(scheme)) || isPortalUrl(url)) return true;
    // Embedded frames (maps, video) stay inside the page; only top-level navigations leave the portal.
    if (Platform.OS === 'ios' && request.isTopFrame === false) return true;
    if (isWhoopSignInUrl(url)) openWhoopSignIn(url);
    else openOutside(url);
    return false;
  }, [openWhoopSignIn]);

  // The portal posts files it creates (PDF reports, calendar files) here, because iOS can't save its temporary blob: links.
  const onMessage = useCallback((event: WebViewMessageEvent) => {
    const { url, data } = event.nativeEvent;
    if (!isPortalUrl(url)) return;
    const statusBarColor = parseStatusBarMessage(data);
    if (statusBarColor !== undefined) {
      const strip = statusBarColor ?? BACKGROUND;
      setTopInsetColor(strip);
      // Switch the clock colour right away, together with the strip, so it is never dark on dark for a moment.
      setStatusBarStyle(isDarkStrip(strip) ? 'light' : 'dark', false);
      return;
    }
    const bottomBarColor = parseBottomBarMessage(data);
    if (bottomBarColor !== undefined) {
      setBottomInsetColor(bottomBarColor);
      return;
    }
    const reminders = parseMedicineRemindersMessage(data);
    if (reminders) {
      setMedicineReminders(reminders)
        .then((status) => webRef.current?.injectJavaScript(remindersStatusScript(status)))
        .catch(() => webRef.current?.injectJavaScript(remindersStatusScript({ permission: 'failed', scheduled: 0 })));
      return;
    }
    const push = parsePushMessage(data);
    if (push) {
      setPush(push)
        .then((status) => webRef.current?.injectJavaScript(pushStatusScript(status)))
        .catch(() => webRef.current?.injectJavaScript(pushStatusScript({ permission: 'failed', token: null })));
      return;
    }
    if (isOpenSettingsMessage(data)) {
      void Linking.openSettings().catch(() => undefined);
      return;
    }
    const request = parseSaveFileMessage(data);
    if (!request) return;
    saveAndShareFile(request).catch(() => Alert.alert(strings.saveFileFailedTitle, strings.saveFileFailedBody));
  }, []);

  const onNavigationStateChange = useCallback((state: WebViewNavigation) => {
    currentUrl.current = state.url;
    canGoBack.current = state.canGoBack;
    if (!state.loading) webRef.current?.injectJavaScript(RESEND_BARS_SCRIPT);
  }, []);

  const retry = useCallback(() => {
    setLoadFailed(false);
    setStartUrl((url) => (isPortalUrl(currentUrl.current) ? currentUrl.current : url));
    setWebKey((key) => key + 1);
  }, []);

  if (!startUrl) return null;

  return (
    <SafeAreaProvider>
      {/* Light clock and battery on a dark strip (app dark mode), dark ones otherwise. */}
      <StatusBar style={isDarkStrip(topInsetColor) ? 'light' : 'dark'} />
      {/* The top strip (behind the clock) gets its own colour so it can dim with the page's sheets and menu (QA-102); on iPhone the page runs under the home bar (BOTTOM_EDGES); elsewhere the bottom strip takes the colour at the bottom of the page. */}
      <SafeAreaView style={[styles.root, { backgroundColor: topInsetColor }]} edges={['top']}>
        <SafeAreaView style={[styles.root, { backgroundColor: bottomInsetColor }]} edges={BOTTOM_EDGES}>
          <WebView<object>
            key={webKey}
            ref={webRef}
            source={{ uri: startUrl }}
            style={styles.web}
            applicationNameForUserAgent={USER_AGENT_SUFFIX}
            injectedJavaScriptBeforeContentLoaded={BOOTSTRAP_SCRIPT}
            onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
            onNavigationStateChange={onNavigationStateChange}
            onLoadStart={() => {
              setTopInsetColor(BACKGROUND);
              setBottomInsetColor(BACKGROUND);
            }}
            onMessage={onMessage}
            onOpenWindow={({ nativeEvent }) => {
              const { targetUrl } = nativeEvent;
              if (isPortalUrl(targetUrl)) {
                webRef.current?.injectJavaScript(`window.location.assign(${JSON.stringify(targetUrl)}); true;`);
              } else {
                openOutside(targetUrl);
              }
            }}
            onLoadEnd={() => {
              hideSplash();
              webRef.current?.injectJavaScript(RESEND_BARS_SCRIPT);
            }}
            onError={({ nativeEvent }) => {
              hideSplash();
              if (!IGNORED_ERROR_CODES.has(nativeEvent.code)) setLoadFailed(true);
            }}
            onContentProcessDidTerminate={() => webRef.current?.reload()}
            onRenderProcessGone={() => setWebKey((key) => key + 1)}
            allowsBackForwardNavigationGestures
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
            sharedCookiesEnabled
            setSupportMultipleWindows
            javaScriptCanOpenWindowsAutomatically
            contentInsetAdjustmentBehavior="never"
            // Only the iOS wrapper converts 'normal' to a number; Android's native prop is a Double.
            decelerationRate={Platform.OS === 'ios' ? 'normal' : undefined}
            textInteractionEnabled
            webviewDebuggingEnabled={__DEV__}
          />
          {loadFailed ? (
            <StatusScreen testID="screen-offline" title={strings.offlineTitle} body={strings.offlineBody} actionLabel={strings.retry} onAction={retry} />
          ) : null}
        </SafeAreaView>
      </SafeAreaView>
      {locked ? (
        <StatusScreen
          testID="screen-locked"
          title={strings.lockedTitle}
          body={strings.lockedBody}
          actionLabel={strings.unlock}
          onAction={() => void unlock()}
          fullScreen
        />
      ) : covered ? (
        <View style={[StyleSheet.absoluteFill, styles.cover]} />
      ) : null}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BACKGROUND },
  web: { flex: 1, backgroundColor: BACKGROUND },
  cover: { backgroundColor: BACKGROUND },
});
