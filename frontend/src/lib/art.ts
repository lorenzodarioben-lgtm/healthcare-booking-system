// Generated picture derivatives, imported statically so Vite hashes and emits every
// asset with zero inline bloat and clean MIME types under Nginx.
import archMorning1140Avif from "../assets/art/arch-morning-1140.avif";
import archMorning1140Webp from "../assets/art/arch-morning-1140.webp";
import archMorning760Avif from "../assets/art/arch-morning-760.avif";
import archMorning760Webp from "../assets/art/arch-morning-760.webp";
import archNoon1140Avif from "../assets/art/arch-noon-1140.avif";
import archNoon1140Webp from "../assets/art/arch-noon-1140.webp";
import archNoon760Avif from "../assets/art/arch-noon-760.avif";
import archNoon760Webp from "../assets/art/arch-noon-760.webp";
import archAfternoon1140Avif from "../assets/art/arch-afternoon-1140.avif";
import archAfternoon1140Webp from "../assets/art/arch-afternoon-1140.webp";
import archAfternoon760Avif from "../assets/art/arch-afternoon-760.avif";
import archAfternoon760Webp from "../assets/art/arch-afternoon-760.webp";
import archEvening1140Avif from "../assets/art/arch-evening-1140.avif";
import archEvening1140Webp from "../assets/art/arch-evening-1140.webp";
import archEvening760Avif from "../assets/art/arch-evening-760.avif";
import archEvening760Webp from "../assets/art/arch-evening-760.webp";

import tallMorning800Avif from "../assets/art/tall-morning-800.avif";
import tallMorning800Webp from "../assets/art/tall-morning-800.webp";
import tallNoon800Avif from "../assets/art/tall-noon-800.avif";
import tallNoon800Webp from "../assets/art/tall-noon-800.webp";
import tallAfternoon800Avif from "../assets/art/tall-afternoon-800.avif";
import tallAfternoon800Webp from "../assets/art/tall-afternoon-800.webp";
import tallEvening800Avif from "../assets/art/tall-evening-800.avif";
import tallEvening800Webp from "../assets/art/tall-evening-800.webp";

import roomNoon1586Avif from "../assets/art/room-noon-1586.avif";
import roomNoon1586Webp from "../assets/art/room-noon-1586.webp";
import roomNoon900Avif from "../assets/art/room-noon-900.avif";
import roomNoon900Webp from "../assets/art/room-noon-900.webp";

import bay1240Avif from "../assets/art/bay-1240.avif";
import bay1240Webp from "../assets/art/bay-1240.webp";
import bay720Avif from "../assets/art/bay-720.avif";
import bay720Webp from "../assets/art/bay-720.webp";

import meiChen720Avif from "../assets/art/mei-chen-720.avif";
import meiChen720Webp from "../assets/art/mei-chen-720.webp";
import meiChen240Avif from "../assets/art/mei-chen-240.avif";
import meiChen240Webp from "../assets/art/mei-chen-240.webp";

import type { Plate } from "./light";

export interface PictureSet {
  avifSet: string;
  webpSet: string;
  fallback: string;
  width: number;
  height: number;
}

export const ARCH_PLATES: Record<Plate, PictureSet> = {
  morning: {
    avifSet: `${archMorning760Avif} 760w, ${archMorning1140Avif} 1140w`,
    webpSet: `${archMorning760Webp} 760w, ${archMorning1140Webp} 1140w`,
    fallback: archMorning1140Webp,
    width: 1140,
    height: 992
  },
  noon: {
    avifSet: `${archNoon760Avif} 760w, ${archNoon1140Avif} 1140w`,
    webpSet: `${archNoon760Webp} 760w, ${archNoon1140Webp} 1140w`,
    fallback: archNoon1140Webp,
    width: 1140,
    height: 992
  },
  afternoon: {
    avifSet: `${archAfternoon760Avif} 760w, ${archAfternoon1140Avif} 1140w`,
    webpSet: `${archAfternoon760Webp} 760w, ${archAfternoon1140Webp} 1140w`,
    fallback: archAfternoon1140Webp,
    width: 1140,
    height: 992
  },
  evening: {
    avifSet: `${archEvening760Avif} 760w, ${archEvening1140Avif} 1140w`,
    webpSet: `${archEvening760Webp} 760w, ${archEvening1140Webp} 1140w`,
    fallback: archEvening1140Webp,
    width: 1140,
    height: 992
  }
};

export const TALL_PLATES: Record<Plate, PictureSet> = {
  morning: { avifSet: `${tallMorning800Avif} 800w`, webpSet: `${tallMorning800Webp} 800w`, fallback: tallMorning800Webp, width: 800, height: 992 },
  noon: { avifSet: `${tallNoon800Avif} 800w`, webpSet: `${tallNoon800Webp} 800w`, fallback: tallNoon800Webp, width: 800, height: 992 },
  afternoon: { avifSet: `${tallAfternoon800Avif} 800w`, webpSet: `${tallAfternoon800Webp} 800w`, fallback: tallAfternoon800Webp, width: 800, height: 992 },
  evening: { avifSet: `${tallEvening800Avif} 800w`, webpSet: `${tallEvening800Webp} 800w`, fallback: tallEvening800Webp, width: 800, height: 992 }
};

export const ROOM_NOON: PictureSet = {
  avifSet: `${roomNoon900Avif} 900w, ${roomNoon1586Avif} 1586w`,
  webpSet: `${roomNoon900Webp} 900w, ${roomNoon1586Webp} 1586w`,
  fallback: roomNoon1586Webp,
  width: 1586,
  height: 992
};

export const BAY_PRINT: PictureSet = {
  avifSet: `${bay720Avif} 720w, ${bay1240Avif} 1240w`,
  webpSet: `${bay720Webp} 720w, ${bay1240Webp} 1240w`,
  fallback: bay1240Webp,
  width: 1240,
  height: 558
};

export const MEI_CHEN_PORTRAIT: PictureSet = {
  avifSet: `${meiChen240Avif} 240w, ${meiChen720Avif} 720w`,
  webpSet: `${meiChen240Webp} 240w, ${meiChen720Webp} 720w`,
  fallback: meiChen720Webp,
  width: 720,
  height: 900
};
