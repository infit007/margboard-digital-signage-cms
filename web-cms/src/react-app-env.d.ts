// Legacy marquee intrinsic element declaration (strict typing)
import type { DetailedHTMLProps, HTMLAttributes } from "react";

declare namespace JSX {
  interface IntrinsicElements {
    marquee: DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;
  }
}
