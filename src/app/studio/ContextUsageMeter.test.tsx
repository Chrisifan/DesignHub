import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ContextUsageMeter } from './ContextUsageMeter';

it('shows input budget consumption separately from a larger model capacity', () => {
  render(<ContextUsageMeter locale="en" usage={{ inputTokens: 32000, inputBudget: 64000, contextWindow: 1050000, capacitySource: 'catalog', source: 'provider', timestamp: '2026-12-14T00:00:00Z' }} />);
  expect(screen.getByRole('status')).toHaveAccessibleName(/Input budget 32,000 \/ 64,000 tokens, 50%/u);
  expect(screen.getByRole('status')).toHaveAccessibleName(/1,050,000/u);
});
it('marks a fallback window unverified rather than presenting it as measured model capacity', () => {
  render(<ContextUsageMeter locale="en" usage={{ inputTokens: 8000, inputBudget: 16000, contextWindow: 20096, capacitySource: 'fallback', source: 'estimated', timestamp: '2026-12-14T00:00:00Z' }} />);
  expect(screen.getByRole('status')).toHaveAccessibleName(/Model capacity unverified/u);
});

it('treats legacy manual capacity estimates as unverified', () => {
  render(<ContextUsageMeter locale="en" usage={{ inputTokens: 8000, inputBudget: 16000, contextWindow: 2000000, capacitySource: 'manual', source: 'estimated', timestamp: '2026-12-14T00:00:00Z' }} />);
  expect(screen.getByRole('status')).toHaveAccessibleName(/Model capacity unverified/u);
  expect(screen.getByRole('status')).not.toHaveAccessibleName(/Model window 2,000,000/u);
});
