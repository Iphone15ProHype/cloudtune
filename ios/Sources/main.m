#import <AVFoundation/AVFoundation.h>
#import "CTApp.h"

@implementation CTAppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
  // Music keeps playing with the screen locked or the app in the background.
  AVAudioSession *s = AVAudioSession.sharedInstance;
  [s setCategory:AVAudioSessionCategoryPlayback mode:AVAudioSessionModeDefault options:0 error:nil];
  [s setActive:YES error:nil];
  [application beginReceivingRemoteControlEvents];
  return YES;
}

- (UISceneConfiguration *)application:(UIApplication *)application configurationForConnectingSceneSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
  UISceneConfiguration *c = [[UISceneConfiguration alloc] initWithName:@"Default" sessionRole:session.role];
  c.delegateClass = CTSceneDelegate.class;
  return c;
}

@end

@implementation CTSceneDelegate

- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
  if (![scene isKindOfClass:UIWindowScene.class]) return;
  self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
  self.window.backgroundColor = UIColor.blackColor;
  // iPhone: the system tab bar (Liquid Glass on iOS 26) around the page. iPad: the desktop layout.
  BOOL phone = UIDevice.currentDevice.userInterfaceIdiom == UIUserInterfaceIdiomPhone;
  self.window.rootViewController = phone ? [CTTabController new] : [CTWebController new];
  [self.window makeKeyAndVisible];
}

@end

int main(int argc, char *argv[]) {
  @autoreleasepool {
    return UIApplicationMain(argc, argv, nil, NSStringFromClass(CTAppDelegate.class));
  }
}
