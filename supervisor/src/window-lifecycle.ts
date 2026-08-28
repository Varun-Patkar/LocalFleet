export type SupervisorState = "starting" | "ready" | "hidden" | "quitting";

export interface WindowPort {
  show(): void;
  focus(): void;
  restore(): void;
  hide(): void;
  isMinimized(): boolean;
}

export interface CloseEventPort {
  preventDefault(): void;
}

export interface WindowLifecycle {
  readonly state: SupervisorState;
  markReady(): void;
  show(): void;
  handleClose(event: CloseEventPort): void;
  beginQuit(): void;
}

export function createWindowLifecycle(window: WindowPort): WindowLifecycle {
  let state: SupervisorState = "starting";

  return {
    get state() {
      return state;
    },
    markReady() {
      state = "ready";
    },
    show() {
      if (state === "starting" || state === "quitting") {
        return;
      }
      if (window.isMinimized()) {
        window.restore();
      }
      window.show();
      window.focus();
      state = "ready";
    },
    handleClose(event) {
      if (state === "quitting") {
        return;
      }
      event.preventDefault();
      window.hide();
      state = "hidden";
    },
    beginQuit() {
      state = "quitting";
    },
  };
}