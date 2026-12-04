"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function QrCodeSvg({
  value,
  size = 180,
  darkColor = "#202124",
  lightColor = "#FFFFFF",
}: {
  value: string;
  size?: number;
  darkColor?: string;
  lightColor?: string;
}) {
  const [svgMarkup, setSvgMarkup] = useState<string>("");

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: "svg",
      margin: 1,
      width: size,
      color: {
        dark: darkColor,
        light: lightColor,
      },
    })
      .then((svg) => {
        if (active) setSvgMarkup(svg);
      })
      .catch(() => {
        if (active) setSvgMarkup("");
      });
    return () => {
      active = false;
    };
  }, [value, size, darkColor, lightColor]);

  if (!svgMarkup) {
    return (
      <div
        className="rounded-lg bg-[#F5F7FB] border border-[#DADCE0] animate-pulse"
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <div
      className="inline-block overflow-hidden rounded-lg"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}
