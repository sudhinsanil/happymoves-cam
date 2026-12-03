
import { lazy } from 'react';
import { defineModule } from '@/core/types/module';

export default defineModule({
  id: 'task6-neck-vertical',
  title: 'Neck Vertical – Up & Down Star Catcher',
  summary:
    'A head-controlled vertical flying game that uses gentle neck flexion and extension to collect stars and crystals.',
  categoryId: 'weight-shifting-and-balance',
  activityId: 'cervical-flexion-extension',
  status: 'demo',
  requiresCamera: true,
  tracking: ['pose'],
  component: lazy(() => import('./NeckVerticalModule')),
});
