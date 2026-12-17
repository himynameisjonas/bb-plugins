import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { mountMessageClock } from "./message-clock.js";

export default definePluginApp((app) => {
  app.contentScripts.register({ id: "message-clock", mount: mountMessageClock });
});
