import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildFfmpegArgs, parseVideoSize } from '../record.js';

describe('stageblock record helpers', () => {
  it('parses valid WxH sizes and rejects odd/invalid dimensions', () => {
    assert.deepEqual(parseVideoSize(), { width: 1920, height: 1080 });
    assert.deepEqual(parseVideoSize('1280x720'), { width: 1280, height: 720 });
    assert.throws(() => parseVideoSize('1921x1080'), /even/i);
    assert.throws(() => parseVideoSize('bad-size'), /Invalid --size/i);
  });

  it('builds broadcast-safe H.264 High Rec.709 TV-range FFmpeg args with optional loop overlap and audio', () => {
    const basic = buildFfmpegArgs({
      fps: 30,
      durationSec: 10,
      loopOverlapSec: 0,
      outPath: '/tmp/out.mp4',
    });
    assert.ok(basic.includes('libx264'));
    assert.ok(basic.includes('high'));
    assert.ok(basic.includes('yuv420p'));
    assert.ok(basic.includes('bt709'));
    assert.ok(basic.includes('tv'));
    assert.ok(basic.includes('18'));
    assert.ok(basic.includes('16M'));
    assert.ok(basic.includes('32M'));
    assert.ok(basic.includes('+faststart'));
    assert.ok(basic.includes('-an'));
    assert.ok(!basic.includes('-filter_complex'));

    const loopWithAudio = buildFfmpegArgs({
      fps: 30,
      durationSec: 12,
      loopOverlapSec: 0.6,
      outPath: '/tmp/loop.mp4',
      audioPath: '/tmp/score.wav',
    });
    const fcIdx = loopWithAudio.indexOf('-filter_complex');
    assert.ok(fcIdx !== -1, 'Expected -filter_complex for --loop-overlap');
    const filter = loopWithAudio[fcIdx + 1];
    assert.ok(filter.includes('trim=start=0:end=0.6'));
    assert.ok(filter.includes('trim=start=12:end=12.6'));
    assert.ok(filter.includes('overlay='));
    assert.ok(filter.includes('concat=n=2:v=1:a=0'));
    assert.ok(loopWithAudio.includes('/tmp/score.wav'));
    assert.ok(loopWithAudio.includes('aac'));
    assert.ok(loopWithAudio.includes('-shortest'));
  });
});
