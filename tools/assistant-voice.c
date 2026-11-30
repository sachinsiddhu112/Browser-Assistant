/* Browser Assistant's minimal offline bridge for CMU Flite. */
#include "flite.h"

#ifndef ASSISTANT_VOICE
#define ASSISTANT_VOICE register_cmu_us_slt
#endif
extern cst_voice *ASSISTANT_VOICE(const char *directory);
static cst_voice *voice;
static cst_wave *wave;
static char text[8192];

char *voice_text(void) { return text; }
int voice_synthesize(void) {
  if (!voice) {
    flite_init();
    voice = ASSISTANT_VOICE(0);
    if (!voice) return 0;
  }
  if (wave) delete_wave(wave);
  text[sizeof(text) - 1] = 0;
  wave = flite_text_to_wave(text, voice);
  return wave && wave->num_channels == 1 ? wave->num_samples : 0;
}
short *voice_samples(void) { return wave ? wave->samples : 0; }
int voice_rate(void) { return wave ? wave->sample_rate : 0; }
void voice_release(void) {
  if (wave) delete_wave(wave);
  wave = 0;
}
