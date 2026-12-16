import { mount } from "svelte";
import App from "./App.svelte";
// The fonts, bundled with the app rather than fetched from a font service
// (each script's part is loaded only when the page uses it).
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./app.css";

const target = document.getElementById("app");
if (!target) throw new Error("#app missing");

export default mount(App, { target });
