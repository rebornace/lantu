import React from "react";
import "./Button.css";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

/* Uses CSS variables exported by Lantu (lantu-tokens.css). With aliases configured in the project,
   swap the variable names for your alias names, e.g. var(--color-brand-primary). */
export function Button({ children, ...props }: ButtonProps) {
  return (
    <button type="button" className="lantu-button" {...props}>
      {children}
    </button>
  );
}
