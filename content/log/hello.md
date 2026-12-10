---
title: A place to think out loud
date: 2026-12-10
dek: Notes, half-finished ideas and the odd picture, kept in one column.
---
This is where I'll put things I'm still working out. The front page is for what's finished and has a name; this is for the part before that, when I only know that something is interesting and not yet why.

I'll try to write the way I'd explain it to a friend at the desk: what I tried, what broke, what I think now. Some of it will turn out wrong, and I'd rather leave that visible than tidy it away. A post here is allowed to stop where the thinking stopped.

## What goes in it

Mostly the things I'm building, and the small facts I'd otherwise lose. A few of the regulars:

- bench notes from the drone and the boards, with the numbers I measured
- a line of firmware that took an evening to understand
- something I read and want to be able to find again

Code gets a block of its own, because I'll want to copy it back out later:

```c
// Hold the loop to 1 kHz, whatever else the board is doing.
while (1) {
    wait_for_tick();
    read_imu();
    update_attitude();
}
```

It's a small loop, and most of the work around it is making sure nothing else ever delays it. I'll write that one up properly.

> The first draft of anything is just telling yourself the story.

![The classroom drone on a desk, ring guard on, under the lamp.](/log/img/drone-desk.jpg "The classroom drone on the bench.")

Pictures go in as they were taken, in colour, and the words sit under them. If you'd like to follow along, the [archive](/log/archive) lists everything so far, and there's an RSS feed in the corner.
