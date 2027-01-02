import React from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { Button } from "../react/Button";

const meta: Meta<typeof Button> = {
  title: "Lantu/Button",
  component: Button,
  args: { children: "开始使用" }
};

export default meta;

type Story = StoryObj<typeof Button>;

export const Primary: Story = {};

export const Disabled: Story = {
  args: { disabled: true, children: "不可用" }
};
