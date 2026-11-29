import React, { useRef, useState, useEffect, useCallback } from 'react';
import { BackHandler, Linking, Platform, StatusBar, View, ActivityIndicator, StyleSheet, Text, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import html from './gameHtml';

// L'origine fictive donne au jeu un localStorage persistant (sauvegarde de partie, réglages, langue).
const BASE = 'https://marble-dominos.app/';
// Identifiant du produit « Édition complète » (achat unique, non consommable) créé dans Google Play Console.
const SKU = 'premium';

// La bibliothèque d'achat n'existe pas dans Expo Go : on la charge prudemment pour que le jeu reste testable.
let IAPLIB = null;
try { IAPLIB = require('expo-iap'); } catch (e) { IAPLIB = null; }
// Plein écran paysage : orientation et barre de navigation Android (chargées prudemment, comme l'achat).
let ORIENT = null, NAVBAR = null;
try { ORIENT = require('expo-screen-orientation'); } catch (e) { ORIENT = null; }
try { NAVBAR = require('expo-navigation-bar'); } catch (e) { NAVBAR = null; }

export default function App() {
  const ref = useRef(null);
  const [failed, setFailed] = useState(false);
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const [full, setFull] = useState(false);
  // En paysage (ou en plein écran), on masque la barre de navigation Android pour donner tout l'écran au plateau.
  useEffect(() => {
    if (Platform.OS !== 'android' || !NAVBAR) return;
    const hide = landscape || full;
    try { NAVBAR.setVisibilityAsync(hide ? 'hidden' : 'visible'); if (hide) NAVBAR.setBehaviorAsync('overlay-swipe'); } catch (e) {}
  }, [landscape, full]);
  const toggleFull = useCallback(async () => {
    const on = !full; setFull(on);
    if (!ORIENT) return;
    try {
      if (on) await ORIENT.lockAsync(ORIENT.OrientationLock.LANDSCAPE);
      else await ORIENT.unlockAsync();
    } catch (e) {}
  }, [full]);

  // Le jeu signale l'ouverture/fermeture du panneau « Matières » ; le bouton Retour d'Android le referme au lieu de quitter l'appli.
  const settingsOpen = useRef(false);
  const sheetOpen = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsOpen.current || sheetOpen.current) {
        ref.current?.injectJavaScript("(function(){var h=document.getElementById('cjo');if(h&&!h.hidden){document.getElementById('cjx').click();return}var p=document.getElementById('prsh');if(p&&!p.hidden){document.getElementById('prno').click();return}var s=document.getElementById('set'),b=document.getElementById('rg');if(s&&!s.hidden&&b)b.click()})();true;");
        return true;
      }
      return false;
    });
    return () => h.remove();
  }, []);

  // ---- Achat de l'édition complète (Google Play Billing via expo-iap) ----
  const iap = useRef({ avail: false, price: '', owned: undefined, sure: false });
  const push = useCallback((extra) => {
    const st = { t: 'state', ...iap.current, ...(extra || {}) };
    ref.current?.injectJavaScript(`window.__iap&&window.__iap(${JSON.stringify(st)});true;`);
  }, []);
  const refreshOwned = useCallback(async () => {
    if (!IAPLIB) return false;
    const list = await IAPLIB.getAvailablePurchases();
    const own = (list || []).find((p) => p.productId === SKU && p.purchaseState === 'purchased');
    iap.current.owned = !!own;
    iap.current.sure = true;
    if (own && own.isAcknowledgedAndroid === false) {
      try { await IAPLIB.finishTransaction({ purchase: own, isConsumable: false }); } catch (e) {}
    }
    return !!own;
  }, []);
  useEffect(() => {
    if (!IAPLIB) return;
    const subs = [];
    (async () => {
      try {
        await IAPLIB.initConnection();
        subs.push(IAPLIB.purchaseUpdatedListener(async (p) => {
          if (p.productId !== SKU) return;
          if (p.purchaseState === 'purchased') {
            try { await IAPLIB.finishTransaction({ purchase: p, isConsumable: false }); } catch (e) {}
            iap.current.owned = true; iap.current.sure = true;
            push({ msg: 'ok' });
          } else if (p.purchaseState === 'pending') {
            push({ msg: 'pending' });
          }
        }));
        subs.push(IAPLIB.purchaseErrorListener((e) => {
          push({ msg: e && e.code === 'user-cancelled' ? 'cancel' : 'error' });
        }));
        try {
          const prods = await IAPLIB.fetchProducts({ skus: [SKU], type: 'in-app' });
          const p = (prods || []).find((x) => x.id === SKU);
          if (p) { iap.current.avail = true; iap.current.price = p.displayPrice || ''; }
        } catch (e) {}
        try { await refreshOwned(); } catch (e) {}
      } catch (e) {}
      push();
    })();
    return () => { subs.forEach((s) => s && s.remove && s.remove()); try { IAPLIB.endConnection(); } catch (e) {} };
  }, [push, refreshOwned]);

  const onMessage = useCallback(async (e) => {
    const d = e.nativeEvent.data;
    if (d === 'set:open' || d === 'set:closed') { settingsOpen.current = d === 'set:open'; return; }
    let m = null;
    try { m = JSON.parse(d); } catch (err) { return; }
    if (!m || !m.t) return;
    if (m.t === 'hello') { push(); return; }
    if (m.t === 'store') {
      // Onglet « Collection » : ouvre la fiche Play Store d'une autre appli de Marbre (market://, sinon le lien https).
      const pkg = String(m.pkg || '');
      if (!/^com\.marble[a-z0-9]+\.jeu$/.test(pkg)) return;
      const web = 'https://play.google.com/store/apps/details?id=' + pkg;
      if (Platform.OS === 'android') {
        Linking.openURL('market://details?id=' + pkg).catch(() => Linking.openURL(web).catch(() => {}));
      } else {
        Linking.openURL(web).catch(() => {});
      }
      return;
    }
    if (m.t === 'sheet') { sheetOpen.current = !!m.open; return; }
    if (m.t === 'land') { toggleFull(); return; }
    if (!IAPLIB) { push({ msg: 'unavail' }); return; }
    if (m.t === 'buy') {
      if (!iap.current.avail) {
        try {
          const prods = await IAPLIB.fetchProducts({ skus: [SKU], type: 'in-app' });
          const p = (prods || []).find((x) => x.id === SKU);
          if (p) { iap.current.avail = true; iap.current.price = p.displayPrice || ''; }
        } catch (err) {}
        if (!iap.current.avail) { push({ msg: 'unavail' }); return; }
      }
      try {
        await IAPLIB.requestPurchase({ request: { google: { skus: [SKU] }, apple: { sku: SKU } }, type: 'in-app' });
      } catch (err) { push({ msg: err && err.code === 'user-cancelled' ? 'cancel' : 'error' }); }
    } else if (m.t === 'restore') {
      try {
        try { await IAPLIB.restorePurchases(); } catch (err) {}
        const ok = await refreshOwned();
        push({ msg: ok ? 'restored' : 'none' });
      } catch (err) { push({ msg: 'error' }); }
    }
  }, [push, refreshOwned, toggleFull]);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#050506" hidden={landscape || full} />
      <SafeAreaView style={s.root} edges={landscape || full ? ['left', 'right'] : ['top', 'bottom', 'left', 'right']}>
        {failed ? (
          <View style={s.center}><Text style={s.err}>Impossible de charger le jeu.</Text></View>
        ) : (
          <WebView
            ref={ref}
            originWhitelist={['*']}
            source={{ html, baseUrl: BASE }}
            style={s.web}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            overScrollMode="never"
            bounces={false}
            setSupportMultipleWindows={false}
            allowsLinkPreview={false}
            injectedJavaScript={"(function(){var s=document.getElementById('set');if(!s||!window.ReactNativeWebView)return;var send=function(){window.ReactNativeWebView.postMessage(s.hidden?'set:closed':'set:open')};new MutationObserver(send).observe(s,{attributes:true,attributeFilter:['hidden']});send()})();true;"}
            onMessage={onMessage}
            onLoadEnd={() => push()}
            startInLoadingState
            renderLoading={() => <View style={s.center}><ActivityIndicator color="#cdac5f" /></View>}
            onError={() => setFailed(true)}
            // Les liens externes (polices) ne sont pas ouverts dans le jeu.
            onShouldStartLoadWithRequest={(r) => r.url === 'about:blank' || r.url.startsWith(BASE) || r.url.startsWith('data:') || r.url.startsWith('https://fonts.')}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#050506' },
  web: { flex: 1, backgroundColor: '#050506' },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: '#050506' },
  err: { color: '#ecedf0' },
});
