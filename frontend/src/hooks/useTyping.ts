import { useEffect, useState } from 'react';

const NO_KEYBOARD = /^(checkbox|radio|button|submit|reset|file|range|color|image)$/;

/** Whether focusing this element brings up the on-screen keyboard. */
export function opensKeyboard(el: Element | null): boolean {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  return el instanceof HTMLInputElement && !el.readOnly && !NO_KEYBOARD.test(el.type);
}

/**
 * True while text is being typed. The phone layout hides the bottom nav then:
 * iOS scrolls the page under the keyboard without moving fixed elements along,
 * which left the nav floating in the middle of the screen.
 */
export function useTyping(): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let keyboardSeen = false;
    const viewport = window.visualViewport;
    // Waits a moment, so the tap that closes the keyboard cannot land on the nav.
    const stop = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setTyping(false), 250);
    };
    const onFocus = () => {
      if (!opensKeyboard(document.activeElement)) return;
      clearTimeout(timer);
      keyboardSeen = false;
      setTyping(true);
    };
    // Android's back button closes the keyboard but leaves the field focused.
    const onResize = () => {
      if (!viewport || !opensKeyboard(document.activeElement)) return;
      const open = document.documentElement.clientHeight - viewport.height * viewport.scale > 120;
      if (open) { keyboardSeen = true; clearTimeout(timer); setTyping(true); }
      else if (keyboardSeen) stop();
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', stop);
    viewport?.addEventListener('resize', onResize);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', stop);
      viewport?.removeEventListener('resize', onResize);
    };
  }, []);
  return typing;
}
