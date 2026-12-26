import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canShareScreen,
  getShareSupportMessage,
  formatSharingErrorMessage,
  captureDisplayMedia,
  setStreamAudioMuted,
  stopAllTracks,
  setStoredSystemAudioPreference,
} from '../src/features/room/media/display-media.ts';
import { MockMediaStream, MockMediaStreamTrack } from './mock-webrtc.js';

test('media: canShareScreen detects presence of getDisplayMedia', () => {
  // In node environment without navigator
  assert.equal(canShareScreen(), false);

  // In secure context with mocked navigator and getDisplayMedia
  globalThis.window = { isSecureContext: true };
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        getDisplayMedia: async () => new MockMediaStream(),
      },
    },
    configurable: true,
    writable: true,
  });
  assert.equal(canShareScreen(), true);

  // In insecure context (HTTP or non-secure), must return false
  globalThis.window = { isSecureContext: false };
  assert.equal(canShareScreen(), false, 'Insecure context must not allow screen share');

  // Without getDisplayMedia function
  globalThis.window = { isSecureContext: true };
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: {} },
    configurable: true,
    writable: true,
  });
  assert.equal(canShareScreen(), false, 'Missing getDisplayMedia must return false');

  delete globalThis.window;
  if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
  else delete globalThis.navigator;
});

test('media: formatSharingErrorMessage maps standard errors to user-friendly messages', () => {
  assert.match(
    formatSharingErrorMessage({ name: 'NotAllowedError' }),
    /permissão recusada ou compartilhamento cancelado/i,
  );
  assert.match(
    formatSharingErrorMessage({ name: 'AbortError' }),
    /seletor de tela foi fechado/i,
  );
  assert.match(
    formatSharingErrorMessage({ name: 'NotReadableError' }),
    /não permitiu ler a tela/i,
  );
  assert.match(
    formatSharingErrorMessage({ name: 'SecurityError' }),
    /bloqueou a captura/i,
  );
});

test('media: captureDisplayMedia NEVER uses getUserMedia and NEVER captures microphone', async () => {
  let getUserMediaCalled = false;
  let getDisplayMediaCalled = false;
  let receivedConstraints = null;

  globalThis.window = { isSecureContext: true };
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        getUserMedia: async () => {
          getUserMediaCalled = true;
          throw new Error('getUserMedia should NEVER be called');
        },
        getDisplayMedia: async (constraints) => {
          getDisplayMediaCalled = true;
          receivedConstraints = constraints;
          return new MockMediaStream([
            new MockMediaStreamTrack('video'),
            new MockMediaStreamTrack('audio'),
          ]);
        },
      },
    },
    configurable: true,
    writable: true,
  });

  const stream = await captureDisplayMedia({ priority: 'sharpness', profile: 'balanced', fps: 20 });
  assert.equal(getUserMediaCalled, false, 'getUserMedia must NEVER be called');
  assert.equal(getDisplayMediaCalled, true);
  assert.equal(receivedConstraints.audio, true, 'Audio should be display audio');
  assert.equal(receivedConstraints.video.width.max, 1920);
  assert.equal(receivedConstraints.video.frameRate.max, 60, 'Native envelope must allow future FPS increases without recapture');
  assert.equal(receivedConstraints.video.frameRate.ideal, 60);

  delete globalThis.window;
  if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
  else delete globalThis.navigator;
});

test('media: capture offers only tab audio unless system audio was opted in', async () => {
  const stored = new Map();
  let received = null;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = {
    isSecureContext: true,
    localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { getDisplayMedia: async options => { received = options; return new MockMediaStream([new MockMediaStreamTrack('video')]); } } },
    configurable: true,
    writable: true,
  });
  const quality = { priority: 'sharpness', profile: 'balanced', fps: 20 };
  await captureDisplayMedia(quality);
  assert.equal(received.audio, true);
  assert.equal(received.systemAudio, 'exclude');
  assert.equal(received.windowAudio, 'exclude');
  assert.equal(received.video.displaySurface, 'browser');
  setStoredSystemAudioPreference(true);
  await captureDisplayMedia(quality);
  assert.equal(received.systemAudio, 'include');
  assert.equal('windowAudio' in received, false);
  assert.equal('displaySurface' in received.video, false);
  delete globalThis.window;
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else delete globalThis.navigator;
});

test('media: setStreamAudioMuted toggles only audio track enabled state', () => {
  const videoTrack = new MockMediaStreamTrack('video');
  const audioTrack = new MockMediaStreamTrack('audio');
  const stream = new MockMediaStream([videoTrack, audioTrack]);

  assert.equal(videoTrack.enabled, true);
  assert.equal(audioTrack.enabled, true);

  setStreamAudioMuted(stream, true);
  assert.equal(videoTrack.enabled, true, 'Video track must stay enabled');
  assert.equal(audioTrack.enabled, false, 'Audio track must be disabled');

  setStreamAudioMuted(stream, false);
  assert.equal(videoTrack.enabled, true);
  assert.equal(audioTrack.enabled, true);
});

test('media: stopAllTracks stops all tracks without emitting ended', () => {
  const videoTrack = new MockMediaStreamTrack('video');
  const audioTrack = new MockMediaStreamTrack('audio');
  let endedFired = false;
  videoTrack.addEventListener('ended', () => {
    endedFired = true;
  });

  const stream = new MockMediaStream([videoTrack, audioTrack]);
  stopAllTracks(stream);

  assert.equal(videoTrack.readyState, 'ended');
  assert.equal(audioTrack.readyState, 'ended');
  assert.equal(endedFired, false);
});

test('media: simulated native interruption emits ended once', () => {
  const track = new MockMediaStreamTrack('video');
  let events = 0;
  track.addEventListener('ended', () => { events++; });
  track.endNatively();
  track.endNatively();
  assert.equal(track.readyState, 'ended');
  assert.equal(events, 1);
});

test('capture limits, hints, small sources, failures and serialized updates preserve audio', async () => {
  const { applyCaptureQuality } = await import('../src/features/room/media/display-media.ts');
  const video = new MockMediaStreamTrack('video');
  video.contentHint = '';
  const applied = [];
  let settings = {};
  video.getSettings = () => settings;
  video.getCapabilities = () => ({ width: { max: 640 }, height: { max: 360 }, frameRate: { max: 60 } });
  let release;
  video.applyConstraints = async limits => {
    if (!applied.length) await new Promise(resolve => { release = resolve; });
    applied.push(limits);
    settings = { width: limits.width.max, height: limits.height.max, frameRate: limits.frameRate.max };
  };
  const old = applyCaptureQuality(video, { priority: 'motion', profile: 'ultra', fps: 60 });
  await new Promise(resolve => setImmediate(resolve));
  const latest = applyCaptureQuality(video, { priority: 'sharpness', profile: 'economy', fps: 20 });
  release();
  assert.deepEqual(await Promise.all([old, latest]), [true, true]);
  assert.equal(video.contentHint, 'text');
  assert.deepEqual(settings, { width: 640, height: 360, frameRate: 20 });
  assert.equal(video.enabled, true);
  video.applyConstraints = async () => { throw new Error('unsupported'); };
  assert.equal(await applyCaptureQuality(video, { priority: 'motion', profile: 'ultra', fps: 60 }), false);
  delete video.contentHint;
  delete video.applyConstraints;
  assert.equal(await applyCaptureQuality(video, { priority: 'motion', profile: 'ultra', fps: 60 }), false);
});
