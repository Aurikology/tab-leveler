// Runs a fixed 30 s test programme through tl::Leveler and prints, every 100 ms, the input
// loudness, the output loudness (measured by a second BS.1770 meter on the processed audio) and
// the leveler gain, as CSV. tools/plot_readme.py draws the README chart from this output.
//
// The programme is synthetic and deterministic (integer LCG noise, no audio files), shaped like
// the tabs the extension is for:
//   0-10 s   a quiet talk video: noise in syllable-length bursts, about -38 LUFS
//   10-16 s  a loud ad: dense noise, about -9 LUFS
//   16-26 s  normal music: steady tones, about -23 LUFS
//   26-30 s  silence (a pause): the gate must hold the gain, not lift the noise floor
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>

#include "leveler.hpp"

namespace {
constexpr double kPi = 3.14159265358979323846;

struct Gen {
    std::uint32_t seed = 12345;
    double lp = 0;  // one-pole low-pass state, to make the noise less harsh
    float noise() {
        seed = seed * 1664525u + 1013904223u;
        return static_cast<float>(static_cast<double>(seed >> 8) / 16777216.0 * 2.0 - 1.0);
    }
    float at(std::uint64_t t, double rate) {
        const double s = t / rate;
        const float n = noise();
        lp += 0.25 * (n - lp);
        if (s < 10.0) {  // ~4 syllables a second, with a short gap between each
            const double phase = std::fmod(s * 4.0, 1.0);
            const double env = phase < 0.7 ? std::sin(kPi * phase / 0.7) : 0.0;
            return static_cast<float>(0.05 * env * lp);
        }
        if (s < 16.0) return static_cast<float>(0.9 * lp);
        if (s < 26.0)
            return static_cast<float>(0.06 * (std::sin(2 * kPi * 220.0 * s) +
                                              0.6 * std::sin(2 * kPi * 330.0 * s) +
                                              0.4 * std::sin(2 * kPi * 440.0 * s)));
        return 0.0f;
    }
};
}  // namespace

int main() {
    const double rate = 48000.0;
    const std::size_t block = 128, total = static_cast<std::size_t>(30 * rate);
    tl::Leveler lev(rate, 2);
    tl::LoudnessMeter out(rate, 2, false);
    std::vector<float> l(block), r(block);
    float* p[2] = {l.data(), r.data()};
    const float* cp[2] = {l.data(), r.data()};
    Gen g;
    std::uint64_t t = 0;
    std::puts("t_s,in_momentary_lufs,out_momentary_lufs,gain_db");
    for (std::size_t done = 0; done < total; done += block) {
        for (std::size_t i = 0; i < block; ++i) l[i] = r[i] = g.at(t++, rate);
        lev.process(p, block);
        out.process(cp, block);
        if (out.subBlockReady())
            std::printf("%.1f,%.2f,%.2f,%.2f\n", static_cast<double>(t) / rate,
                        lev.inputMomentary(), out.momentary(), lev.gainDb());
    }
    return 0;
}
