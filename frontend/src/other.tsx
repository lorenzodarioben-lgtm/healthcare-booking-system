// Every address but the front page. The room is only sent for where it is going to be seen.
import { open, sendForFront } from "./App.tsx";

if (location.pathname.startsWith("/book")) void sendForFront();
open();
