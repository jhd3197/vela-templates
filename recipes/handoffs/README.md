# Starting a Vela automation from another program

These start an automation in Vela when something happens elsewhere. The other
program keeps its own schedule and its own rules. Vela decides what the message
may do, and only after you allowed it.

1. In Vela, open **Automations**, choose **Start from a blueprint**, then **Note
   from another program**. Allow what it asks for and press **Turn on**.
2. Press **New web address**. Copy the address and the secret; Vela shows the
   secret once.
3. Import one of these files into the other program and fill in both.

| File | Import it in |
| --- | --- |
| `n8n.json` | n8n: **Import from file** in the menu of a workflow. Create a *Header Auth* credential with the name `X-Vela-Automation-Secret` and the secret as its value, and choose it in the step *Tell Vela*. Replace the address there. |
| `node-red.json` | Node-RED: **Import** in the menu. Open the properties of the flow *Tell Vela* and fill in `VELA_ADDRESS` and `VELA_SECRET` under *Environment Variables*. |
| `home-assistant.yaml` | Home Assistant: copy both parts into `configuration.yaml` and `automations.yaml`, and the two values into `secrets.yaml`. |

Each sends the same three fields:

```json
{ "id": "something that is different every time", "title": "Backup finished", "text": "3 GB" }
```

- Vela refuses a body it has already accepted, with 409. That makes trying again
  harmless as long as the `id` stays the same, so a 409 after a retry means that
  the first try arrived.
- The body can be 64 KB at most.
- The address works where Vela itself can be reached. Use `https` when the
  message leaves the computer Vela runs on, because the secret travels with it.
- What arrives is text for the steps of that automation. It cannot choose the
  steps, name another app or start anything else.
- **New web address** in Vela ends the old address and secret.

They were written from the documentation and source of n8n 3.7.6, Node-RED 5.0.12
and Home Assistant 2026.12. What the n8n and Node-RED steps send was tried
against Vela. None of them was run inside its program yet.
