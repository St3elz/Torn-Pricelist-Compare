# Changelog

All notable changes to Torn Pricelist Compare.

## 1.9.0 (2027-01-01)

- Added **Add a whole category** to the **Sell** tab. If the script may read your stock, only the items you own are added
- Added **Remove items without a quantity**
- Changed: **Start trade** opens in the same tab. The list and the suggestions stay saved
- Changed: a buyer search covers up to 100 different items instead of 30. The expected duration is shown for longer lists
- Renamed the quick buttons to **Museum plushies** and **Museum flowers**

## 1.8.0 (2026-12-31)

- Added a trade title: **Start trade** now fills in the title on Torn's trade page, for example `40x Panda Plushie, 25x Xanax | $23,185,405`
- Added a template for the title on the **Sell** tab. An empty template switches this off. Text that is already in the field is never replaced, and the trade is never started for you

## 1.7.0 (2026-12-30)

- Added your item stock to the **Sell** tab: the script shows how many of each item you own and fills in the quantity when you add it
- Added **Refresh stock** and a warning when a quantity is higher than your stock
- Reading the stock needs an API key with Minimal Access. The script asks before it uses a saved key for this, and everything else keeps working with a Public key

## 1.6.0 (2026-12-30)

- Changed the **Sell** tab: search and tap items instead of typing a list, set quantities with plus and minus, and enter what you paid next to each item
- Added quick buttons for all plushies, all flowers and favourite items. Pasting a list is still possible
- Added **Start trade**, which opens a new Torn trade with the suggested buyer. The buyer's name links to the profile

## 1.5.0 (2026-12-29)

- Added a **Sell** tab that finds active buyers for a list of items on TornW3B
- Added suggestions for one, two, three or more trades, with a minimum amount an extra trade has to bring
- Added profit based on your own prices or on what you paid per item
- Bulk prices and prices for complete museum sets are included for the best buyers

## 1.4.2 (2026-12-28)

- Changed: the saved copy of a pricelist is only removed when TornW3B answers that the pricelist was not found for this user. After other errors, including general 404 pages and empty answers, the copy stays available with a notice about its age

## 1.4.1 (2026-12-28)

- Changed: when a pricelist is no longer public or is empty, its saved copy is removed instead of being shown with a notice. Saved copies are still shown while TornW3B is unavailable

## 1.4.0 (2026-12-28)

- Added export and import of the history and favourite pricelists, to use the same lists on other devices

## 1.3.0 (2026-12-28)

### Fixed

- Own prices for blood bags: `+` and `-` types were mixed up
- Own prices and the minimum value filter: amounts with decimals such as `830.50` were read as up to 100 times too high
- Keys that are restricted, paused, inactive or blocked are no longer sent again with every click
- Several open Torn tabs no longer overwrite each other's favourites, history and lists, and now share the request limit
- Own prices you have typed in but not saved are no longer lost when the view changes
- Switching to an empty list of your own no longer shows every item as missing. The comparison pauses until your list has prices
- Data from TornW3B is checked more strictly before it is displayed
- Clicks on recent searches and stars right after a search no longer miss
- Typing while a list is loading no longer loses letters
- Escape closes the window right after opening it
- Item names with accents are found without them, and `Xbox 360` without a price is no longer read as an Xbox for $360

### Added

- Torn PDA: the script asks before it uses the key from the app
- Option to value the museum sets as the sum of their items
- Saved pricelists open with a notice about their age when TornW3B is unavailable
- Notices for prices that are already up to date, invalid filter values, and categories without a percentage or key
- MIT license text

## 1.2.2 (2026-12-28)

- Changed the API key field from a password field to a normal text field. The input is still hidden while you type

## 1.2.1 (2026-12-27)

- Added automatic updates from GitHub

## 1.2.0 (2026-12-27)

- Added an info page with version, author and changelog, opened with the **i** button

## 1.1.2 (2026-12-27)

- Internal cleanup: changed the script's namespace

## 1.1.1 (2026-12-27)

- Fixed hard-to-read text in the settings table

## 1.1.0 (2026-12-27)

- Added market values from TornW3B, so no API key is required
- Added a choice of what percentages are based on: market value, bazaar average or lowest bazaar price
- The Torn API remains available as an alternative source

## 1.0.0 (2026-12-27)

- First version: pricelist comparison, own list, filters, favourites and history
