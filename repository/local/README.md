# __NAME__

A list that lives in your own [Vela](https://github.com/jhd3197/vela) and is the
same on every device that uses it. It needs no account and no other service.

## Install

1. Install [Vela Server](https://github.com/jhd3197/vela/releases/latest).
2. Download the app ZIP from [Releases](https://github.com/__OWNER__/vela-__ID__/releases/latest).
3. In Vela, open **Marketplace**, choose **Add an app**, then the ZIP, and review what it asks for.

## Your data

Vela keeps the list on your server and nothing is sent anywhere else. Options
saves a copy to your device. If you remove the app, Vela keeps the list for when
you install it again.

## Change it

| File | What it holds |
| --- | --- |
| [`__ID__/fields.js`](__ID__/fields.js) | What is kept about each thing. Most changes start and end here |
| [`__ID__/model.js`](__ID__/model.js) | How the list changes, and how it is searched and sorted |
| [`__ID__/app.js`](__ID__/app.js) | The screens |
| [`__ID__/app.json`](__ID__/app.json) | What the app asks for |

[CONTRIBUTING.md](CONTRIBUTING.md) explains the checks. [MIT license](LICENSE).
