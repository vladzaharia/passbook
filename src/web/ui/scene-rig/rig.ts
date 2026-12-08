// The shared rig: the Buddy puppet and the scene props, one lazy chunk for error pages and screens.
// Order matters: props reads the rig's global. The stylesheet loads as a <link> with the chunk; the host
// is the rig's DOM writer (no HTML or style sinks).
import '../../../../assets/scene-rig/scene-rig.css';
import '../../../../assets/scene-rig/buddy-rig.js';
import '../../../../assets/scene-rig/props.js';
import { installHost } from './host.ts';

installHost();
