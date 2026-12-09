import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rankCatalog, type PolyHavenCatalog } from '../polyhaven.js';

describe('rankCatalog synonyms, negative-tag penalties, and NO_MATCH top-5 guarantee', () => {
  const sampleCatalog: PolyHavenCatalog = {
    marble_01: {
      name: 'Marble 01',
      type: 1,
      categories: ['stone'],
      tags: ['marble', 'polished', 'stone'],
      download_count: 50000,
    },
    brushed_bronze_02: {
      name: 'Brushed Bronze 02',
      type: 1,
      categories: ['metal'],
      tags: ['bronze', 'metal', 'brushed'],
      download_count: 42000,
    },
    wood_planks_01: {
      name: 'Wood Planks 01',
      type: 1,
      categories: ['wood'],
      tags: ['wood', 'planks'],
      download_count: 80000,
    },
    asphalt_02: {
      name: 'Asphalt 02',
      type: 1,
      categories: ['concrete', 'road'],
      tags: ['road', 'tarmac'],
      download_count: 35000,
    },
    plaster_wall_01: {
      name: 'Plaster Wall 01',
      type: 1,
      categories: ['plaster'],
      tags: ['stucco', 'wall'],
      download_count: 25000,
    },
    mossy_rock_01: {
      name: 'Mossy Rock 01',
      type: 1,
      categories: ['rock'],
      tags: ['moss', 'rock', 'lichen'],
      download_count: 60000,
    },
  };

  it('expands material synonyms so travertine, brass, and timber match clean PBR textures', () => {
    const travertine = rankCatalog(sampleCatalog, 'travertine', 'texture');
    assert.equal(travertine.matched, true);
    assert.equal(travertine.best?.id, 'marble_01');

    const brass = rankCatalog(sampleCatalog, 'brass', 'texture');
    assert.equal(brass.matched, true);
    assert.equal(brass.best?.id, 'brushed_bronze_02');

    const timber = rankCatalog(sampleCatalog, 'timber', 'texture');
    assert.equal(timber.matched, true);
    assert.equal(timber.best?.id, 'wood_planks_01');
  });

  it('penalizes unrequested rust/dirty/diamond tags so "smooth concrete" picks clean concrete and "brushed brass" returns NO_MATCH when only rusty/patterned metals exist', () => {
    const polyHavenLikeCatalog: PolyHavenCatalog = {
      green_metal_rust: {
        name: 'Green Metal Rust',
        type: 1,
        categories: ['metal', 'rust'],
        tags: ['metal', 'rust', 'green', 'corroded', 'old'],
        download_count: 95000,
      },
      metal_plate: {
        name: 'Metal Plate',
        type: 1,
        categories: ['metal'],
        tags: ['metal', 'plate', 'diamond', 'tread', 'steel'],
        download_count: 88000,
      },
      corrugated_iron: {
        name: 'Corrugated Iron',
        type: 1,
        categories: ['metal'],
        tags: ['metal', 'corrugated', 'iron', 'rust'],
        download_count: 70000,
      },
      brushed_concrete_04: {
        name: 'Brushed Concrete 04',
        type: 1,
        categories: ['concrete'],
        tags: ['concrete', 'brushed', 'rough'],
        download_count: 75000,
      },
      smooth_concrete_floor: {
        name: 'Smooth Concrete Floor',
        type: 1,
        categories: ['concrete', 'floor'],
        tags: ['concrete', 'smooth', 'floor', 'rust', 'dirty', 'damaged'],
        download_count: 64000,
      },
      concrete_wall_006: {
        name: 'Concrete Wall 006',
        type: 1,
        categories: ['concrete', 'wall'],
        tags: ['concrete', 'wall', 'clean', 'flat'],
        download_count: 48000,
      },
    };

    // Clean concrete query must choose clean concrete_wall_006 over rusty smooth_concrete_floor
    const concrete = rankCatalog(polyHavenLikeCatalog, 'smooth concrete', 'texture');
    assert.equal(concrete.matched, true);
    assert.equal(concrete.best?.id, 'concrete_wall_006');

    // Clean metallic query with no clean match must return NO_MATCH rather than green_metal_rust or diamond metal_plate
    const brushedBrass = rankCatalog(polyHavenLikeCatalog, 'brushed brass', 'texture');
    assert.equal(brushedBrass.matched, false);
    assert.equal(brushedBrass.topCandidates.length, 5);

    const bareMetal = rankCatalog(polyHavenLikeCatalog, 'bare metal', 'texture');
    assert.equal(bareMetal.matched, false);
    assert.equal(bareMetal.topCandidates.length, 5);

    // Explicitly querying rust must still match green_metal_rust without penalty
    const rustyMetal = rankCatalog(polyHavenLikeCatalog, 'green rusty metal', 'texture');
    assert.equal(rustyMetal.matched, true);
    assert.equal(rustyMetal.best?.id, 'green_metal_rust');
  });

  it('guarantees non-empty top-5 topCandidates on NO_MATCH even with zero matching tokens', () => {
    const zeroHit = rankCatalog(sampleCatalog, 'zzz_quantum_unicorn', 'model');
    assert.equal(zeroHit.matched, false);
    assert.equal(zeroHit.topCandidates.length, 5);
    assert.equal(zeroHit.topCandidates[0].id, 'wood_planks_01');

    const emptyQuery = rankCatalog(sampleCatalog, '   ', 'texture');
    assert.equal(emptyQuery.matched, false);
    assert.equal(emptyQuery.topCandidates.length, 5);
  });
});
