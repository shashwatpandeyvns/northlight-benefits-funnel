import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { suggestEmail } from '../lib/emailSuggest';
import { installApi, renderApp, setup } from '../test/helpers';

describe('email typo hint', () => {
  it.each([
    ['ada@gmial.com', 'ada@gmail.com'],
    ['ada@gmail.co', 'ada@gmail.com'],
    ['ada@hotmial.com', 'ada@hotmail.com'],
    ['Ada@Yahooo.com', 'ada@yahoo.com'],
  ])('%s -> %s', (input, expected) => {
    expect(suggestEmail(input)).toBe(expected);
  });

  it.each(['ada@gmail.com', 'ada@example.com', 'ada@mail.com', 'ada@', 'not-an-email', 'ada@abc.io'])('leaves %s alone', (input) => {
    expect(suggestEmail(input)).toBeNull();
  });
});

describe('question keyboard support', () => {
  it('arrow keys move focus between options', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await user.click(await screen.findByTestId('start-yes'));
    const first = await screen.findByTestId('option-ssd');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByTestId('option-ssi'));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByTestId('option-none'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByTestId('option-ssd'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByTestId('option-none'));
  });

  it('shows the question number and a progress label', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await user.click(await screen.findByTestId('start-yes'));
    expect(await screen.findByText('Question 1')).toBeInTheDocument();
    expect(screen.getByTestId('progress').getAttribute('aria-valuetext')).toMatch(/^Question 1, \d+% complete$/);
  });
});

describe('offline banner', () => {
  it('appears when the browser goes offline and leaves when it reconnects', async () => {
    installApi();
    setup('/');
    renderApp();
    await screen.findByTestId('start-yes');
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    fireEvent(window, new Event('offline'));
    expect(await screen.findByText(/You.re offline/)).toBeInTheDocument();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    fireEvent(window, new Event('online'));
    expect(screen.queryByText(/You.re offline/)).toBeNull();
    if (original) Object.defineProperty(window.navigator, 'onLine', original);
  });
});
