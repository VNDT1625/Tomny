import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import MediaCapabilityQuickSettings from '@/renderer/pages/settings/components/media/MediaCapabilityQuickSettings';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));
vi.mock('@/renderer/pages/settings/components/media/MediaModelDefaults', () => ({
  default: ({ compact, conversationId }: { compact: boolean; conversationId: string }) => <div>{compact ? 'Compact media defaults' : 'Full media defaults'} · {conversationId}</div>,
}));
function RouteProbe() { return <output>{useLocation().pathname}</output>; }

afterEach(cleanup);
describe('media capability quick settings', () => {
  it('opens the shared compact settings via an icon and links to the consolidated page', async () => {
    render(<MemoryRouter initialEntries={['/conversation/example']}><MediaCapabilityQuickSettings conversationId='example'/><RouteProbe/></MemoryRouter>);
    const icon = screen.getByRole('button', { name: 'Quick AI capability settings' });
    expect(icon).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Compact media defaults')).toBeNull();
    fireEvent.click(icon);
    expect(await screen.findByText('Compact media defaults · example')).toBeTruthy();
    expect(screen.getByText('Applies only to this conversation. You can inherit app defaults.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open AI capability settings' }));
    expect(screen.getByText('/settings/aiconfig')).toBeTruthy();
    expect(icon).toHaveAttribute('aria-expanded', 'false');
  });
});
