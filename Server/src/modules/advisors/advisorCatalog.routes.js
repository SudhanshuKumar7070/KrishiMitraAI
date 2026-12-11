import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const companionKb = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, './knowledge/companionPlanting.kb.json'), 'utf-8')
);
const rotationKb = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, './knowledge/cropRotation.kb.json'), 'utf-8')
);

const router = express.Router();

const RESTORATION_FOCUS_AREAS = [
  { value: 'surface_moisture', label: 'Low Surface Moisture / Dryness' },
  { value: 'bare_soil', label: 'Exposed / Bare Soil' },
  { value: 'erosion_slope', label: 'Slope & Rainwater Runoff / Erosion' },
  { value: 'compaction', label: 'Soil Compaction / Surface Crusting' },
];

const SEASONS = ['Kharif', 'Rabi', 'Zaid', 'Perennial'];

router.get('/catalog', (_req, res) => {
  const companionCrops = Array.from(
    new Set((companionKb.relationships || []).map((r) => String(r.primaryCrop || '').trim()).filter(Boolean))
  ).sort();

  const rotationCrops = Array.from(
    new Set((rotationKb.relationships || []).map((r) => String(r.previousCrop || '').trim()).filter(Boolean))
  ).sort();

  res.status(200).json({
    success: true,
    data: {
      companionCrops,
      rotationCrops,
      restorationFocusAreas: RESTORATION_FOCUS_AREAS,
      seasons: SEASONS,
    },
  });
});

export default router;
