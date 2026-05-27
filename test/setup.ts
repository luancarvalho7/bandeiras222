import * as matchers from "@testing-library/jest-dom/matchers";
import { expect } from "vitest";

Object.assign(globalThis, { expect });
expect.extend(matchers);