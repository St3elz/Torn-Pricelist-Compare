First public release of **Torn Pricelist Compare**, a userscript for desktop and Torn PDA.

![Comparison of two pricelists]({{IMAGE_BASE}}/02-compare-with-my-list.png)

### What it does

- Loads any public TornW3B pricelist and shows each buy price as a percentage of market value
- Compares it with your own prices, taken from TornW3B or entered by hand
- Bases the percentage on market value, bazaar average or lowest bazaar price
- Remembers favourite pricelists, favourite items, loaded lists and recent searches
- Filters by name, category, buy %, minimum value and who pays more
- Shows version, author and changelog on an info page

### Install

**Desktop:** with Tampermonkey or Violentmonkey installed, open [this link]({{INSTALL_URL}}) and confirm.

**Torn PDA:** go to Settings > Advanced Browser Settings > Manage Scripts, tap **+** and paste:

```
{{INSTALL_URL}}
```

No API key is required. A Public key adds item categories and player names. It stays on your device and is only sent to api.torn.com.

See the [README]({{REPO_URL}}#readme) for the full guide.
