import React from "react";
import type { Meta, StoryObj } from "@storybook/react";
// In a real project import the synced lantu-tokens.json (or pass it via a small loader).
import tokens from "./tokens.example.json";

interface TokenColor {
  name: string;
  hex: string;
  alpha: number;
  count: number;
}

interface TokenTypography {
  name: string;
  family: string;
  size: number;
  weight: string;
  lineHeight: number;
  letterSpacing: number;
  color: string;
  count: number;
}

const colors = tokens.colors as TokenColor[];
const typography = tokens.typography as TokenTypography[];

function Swatches() {
  return (
    <div style={{ display: "grid", gap: 24, padding: 24, fontFamily: "sans-serif" }}>
      <section>
        <h2>Colors</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {colors.map((color) => (
            <div key={color.name} style={{ width: 140 }}>
              <div
                style={{
                  height: 72,
                  borderRadius: 8,
                  border: "1px solid #e1e4e8",
                  background: color.alpha < 1 ? `rgba(0,0,0,0)` : color.hex
                }}
              />
              <strong>{color.name}</strong>
              <div style={{ color: "#6b7280", fontSize: 12 }}>{color.hex} · {color.count} uses</div>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>Typography</h2>
        {typography.map((type) => (
          <div key={type.name} style={{ marginBottom: 16 }}>
            <div
              style={{
                fontFamily: type.family,
                fontSize: type.size,
                fontWeight: Number(type.weight) || 400,
                lineHeight: `${type.lineHeight}px`,
                letterSpacing: type.letterSpacing ? `${type.letterSpacing}px` : undefined,
                color: type.color
              }}
            >
              The quick brown fox · 设计交付
            </div>
            <code>{type.name}: {type.family} {type.size}px / {type.weight} · {type.count} uses</code>
          </div>
        ))}
      </section>
      <section>
        <h2>Radii</h2>
        <div style={{ display: "flex", gap: 12 }}>
          {tokens.radii.map((radius) => (
            <div key={radius.name} style={{ textAlign: "center" }}>
              <div style={{ width: 64, height: 64, background: "#2878FF", borderRadius: radius.value }} />
              <code>{radius.name}: {radius.value}</code>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>Shadows</h2>
        {tokens.shadows.map((shadow) => (
          <div key={shadow.name} style={{ width: 180, padding: 20, borderRadius: 8, background: "#fff", boxShadow: shadow.value }}>
            <code>{shadow.name}</code>
          </div>
        ))}
      </section>
    </div>
  );
}

const meta: Meta<typeof Swatches> = {
  title: "Lantu/Design Tokens",
  component: Swatches
};

export default meta;

type Story = StoryObj<typeof Swatches>;

export const Overview: Story = {};
