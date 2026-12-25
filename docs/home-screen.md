# On the Home Screen

Finance opens full screen, without the browser's bars, when you add it to the Home Screen of a phone.

On an iPhone:

1. Open Finance in Safari.
2. Tap Share, then Add to Home Screen.
3. Leave Open as Web App on, if it is shown, and tap Add.

On Android, open Finance in Chrome, then choose Add to Home screen in its menu.

## Signing in

The app on an iPhone keeps its own sign-in, apart from Safari. So the first time, it can ask you to sign in at your provider again. It asks again after `SSO_SESSION_DAYS` ([hosting](hosting.md#sign-in)), one day by default. How long the provider remembers you is up to the provider.

The provider is another site. iOS decides whether its page fills the app or opens in a sheet on top of it. Your provider then sends you back to Finance, and the app goes on from there. Nobody has tried this on a real iPhone yet. If you end up in a sheet that stays open, close it and open Finance again.

Finance needs its server: without a connection it shows no figures.
