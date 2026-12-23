#import "CTApp.h"

// Draws the image into a size x size RGBA buffer (caller frees). NULL if it can't be decoded.
static uint8_t *CTPixels(NSData *data, int size) {
  UIImage *img = [UIImage imageWithData:data];
  if (!img.CGImage) return NULL;
  uint8_t *px = calloc((size_t)size * size * 4, 1);
  CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx = CGBitmapContextCreate(px, size, size, 8, size * 4, cs, kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGColorSpaceRelease(cs);
  if (!ctx) {
    free(px);
    return NULL;
  }
  CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
  CGContextDrawImage(ctx, CGRectMake(0, 0, size, size), img.CGImage);
  CGContextRelease(ctx);
  return px;
}

// The artwork's most vivid hue (or its average colour when it's grey), as in main.js.
NSDictionary *CTArtworkColor(NSData *data) {
  const int S = 40;
  uint8_t *px = CTPixels(data, S);
  if (!px) return nil;
  double bw[12] = {0}, br[12] = {0}, bg[12] = {0}, bb[12] = {0};
  double ar = 0, ag = 0, ab = 0;
  int n = 0;
  for (int i = 0; i < S * S * 4; i += 4) {
    double r = px[i], g = px[i + 1], b = px[i + 2];
    ar += r;
    ag += g;
    ab += b;
    n++;
    double mx = fmax(r, fmax(g, b)), mn = fmin(r, fmin(g, b));
    double v = mx / 255, s = mx ? (mx - mn) / mx : 0;
    if (v < .18 || s < .22) continue;
    double h;
    if (mx == r) h = fmod((g - b) / (mx - mn), 6);
    else if (mx == g) h = (b - r) / (mx - mn) + 2;
    else h = (r - g) / (mx - mn) + 4;
    int bin = (int)floor(fmod(h * 60 + 360, 360) / 30);
    if (bin < 0 || bin > 11) continue;
    double w = s * s * v;
    bw[bin] += w;
    br[bin] += r * w;
    bg[bin] += g * w;
    bb[bin] += b * w;
  }
  free(px);
  int best = 0;
  for (int k = 1; k < 12; k++) if (bw[k] > bw[best]) best = k;
  if (bw[best] > n * .02) return @{ @"r": @(lround(br[best] / bw[best])), @"g": @(lround(bg[best] / bw[best])), @"b": @(lround(bb[best] / bw[best])), @"vivid": @YES };
  return @{ @"r": @(lround(ar / n)), @"g": @(lround(ag / n)), @"b": @(lround(ab / n)), @"vivid": @NO };
}

// Small blurred copy of the artwork for the background (three box-blur passes), as a PNG data URL.
NSString *CTBlurredArt(NSData *data, int radius) {
  const int S = 72;
  uint8_t *px = CTPixels(data, S);
  if (!px) return nil;
  int r = MAX(1, MIN(8, radius));
  float *a = malloc(sizeof(float) * S * S * 4), *tmp = malloc(sizeof(float) * S * S * 4);
  for (int i = 0; i < S * S * 4; i++) a[i] = px[i];
  for (int k = 0; k < 3; k++) {
    for (int pass = 0; pass < 2; pass++) {
      BOOL horizontal = pass == 0;
      float *src = horizontal ? a : tmp, *dst = horizontal ? tmp : a;
      for (int l = 0; l < S; l++) for (int c = 0; c < 4; c++) {
#define AT(i) ((horizontal ? (l * S + MIN(S - 1, MAX(0, (i)))) : (MIN(S - 1, MAX(0, (i))) * S + l)) * 4 + c)
        float sum = 0;
        for (int i = -r; i <= r; i++) sum += src[AT(i)];
        for (int i = 0; i < S; i++) {
          dst[AT(i)] = sum / (2 * r + 1);
          sum += src[AT(i + r + 1)] - src[AT(i - r)];
        }
#undef AT
      }
    }
  }
  for (int i = 0; i < S * S * 4; i++) px[i] = (uint8_t)lroundf(fminf(255, fmaxf(0, a[i])));
  free(a);
  free(tmp);
  CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx = CGBitmapContextCreate(px, S, S, 8, S * 4, cs, kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGColorSpaceRelease(cs);
  CGImageRef cg = ctx ? CGBitmapContextCreateImage(ctx) : NULL;
  if (ctx) CGContextRelease(ctx);
  free(px);
  if (!cg) return nil;
  NSData *png = UIImagePNGRepresentation([UIImage imageWithCGImage:cg]);
  CGImageRelease(cg);
  return png ? [@"data:image/png;base64," stringByAppendingString:[png base64EncodedStringWithOptions:0]] : nil;
}
