import { createApp } from "./app.js";

const { app, close } = createApp();
const port = Number(process.env.PORT || 8080);
const server = app.listen(port, () => console.log(`ImageHost listening on port ${port}`));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => close()));
}
