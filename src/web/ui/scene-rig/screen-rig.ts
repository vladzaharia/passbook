// The screen stage's additions to the rig: hooks, screen props and their stylesheet. A separate chunk after rig.ts,
// so error pages load exactly the rig they always did. screen-ext.js wraps ErrorStage.scene; props-screen.js reads it.
import '../../../../assets/scene-rig/screen-ext.css';
import '../../../../assets/scene-rig/screen-ext.js';
import '../../../../assets/scene-rig/props-screen.js';
// The scenes' own props and kits (stories, groups A, B and D), after the screen props; same files, split under 300 lines.
import '../../../../assets/scene-rig/screen-ext-stories.js';
import '../../../../assets/scene-rig/screen-ext-a.js';
import '../../../../assets/scene-rig/screen-ext-b.js';
import '../../../../assets/scene-rig/screen-ext-d.js';
