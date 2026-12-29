![The Plan balance settings page: display and refresh preferences plus the services and credentials list (sample data)](preview.png)

- **Where to look**: on the stats row under the composer, **Quota** shows the balance or usage of the service used by the current model, while **Today** is today's token total. You can hide Today in settings.
- **Dedicated settings page**: open **Plan balance** from the DSH settings navigation to manage credentials and display preferences. When a token or sign-in is missing, the pill says so directly and the popover offers **Open settings**.
- **Credentials stay local**: personal access tokens and the Qianwen console session go to the local credential store and are only used by Host queries. The browser submits forms but never stores secrets.
- **Details and fallbacks**: open the Quota or Today popover for per-service details. When a value cannot be read, the real reason is shown instead of a made-up number.

![The Quota and Today pills under the composer with the quota details popover open (sample data)](preview-popover.png)
