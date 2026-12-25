# __NAME__

See __NAME__ inside [Vela](https://github.com/jhd3197/vela), from the service
you already run. This version only reads.

## Install

1. Install [Vela Server](https://github.com/jhd3197/vela/releases/latest).
2. Download the app ZIP from [Releases](https://github.com/__OWNER__/vela-__ID__/releases/latest).
3. In Vela, open **Marketplace**, choose **Add an app**, then the ZIP, and review what it asks for.

## Connect it

1. Open the app and enter the address of your service, as the computer that runs
   Vela reaches it.
2. Create a key in the service and paste it in the same place.

Vela keeps the key on the server and makes the requests. The app never receives
it. To look around first, choose **Try demo**: everything in it is made up.

## Your data

Vela stores your favorites and options. What the service answers is not stored.
Removing the app changes nothing in the service.

## If something is wrong

| The app says | Try |
| --- | --- |
| did not accept the saved credential | Create a new key and replace the old one in App settings. |
| Vela could not reach | Open the address on the computer that runs Vela, not on your phone. |
| answered from another address | Use the final address. Vela does not follow redirects. |

## Change it

| File | What it holds |
| --- | --- |
| [`__ID__/source.js`](__ID__/source.js) | The service: its name, addresses and which answers to show |
| [`__ID__/adapter.js`](__ID__/adapter.js) | How answers are read. Change it when `source.js` is not enough |
| [`__ID__/sample.js`](__ID__/sample.js) | Made-up answers, also used by the pretend service in tests |
| [`__ID__/app.json`](__ID__/app.json) | What the app asks for. `connection.allow` lists every request it may make |

[CONTRIBUTING.md](CONTRIBUTING.md) explains the checks. [MIT license](LICENSE).
