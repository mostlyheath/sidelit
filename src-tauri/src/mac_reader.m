// A single TextKit 2 view, owned by the current webview. This bridge never
// interprets Markdown, URLs or paths. Only the host can install a projection.
#import <AppKit/AppKit.h>

@interface SidelitReadingPane : NSScrollView
@property(copy) NSString *session;
@property(strong) NSTextView *page;
@property BOOL complete;
@end
@implementation SidelitReadingPane
@end

static BOOL number(id value, double min, double max) {
    return [value isKindOfClass:NSNumber.class] && [value doubleValue] >= min && [value doubleValue] <= max;
}

static NSColor *rgb(id value) {
    if (!number(value, 0, 0xffffff)) return nil;
    int n = [value intValue];
    return [NSColor colorWithSRGBRed:(n >> 16) / 255.0 green:((n >> 8) & 255) / 255.0
                                blue:(n & 255) / 255.0 alpha:1];
}

static NSFont *face(double size, BOOL serif, BOOL heavy) {
    NSFont *base = [NSFont systemFontOfSize:size weight:heavy ? NSFontWeightSemibold : NSFontWeightRegular];
    if (!serif) return base;
    NSFontDescriptor *d = [base.fontDescriptor fontDescriptorWithDesign:NSFontDescriptorSystemDesignSerif];
    return d ? [NSFont fontWithDescriptor:d size:size] ?: base : base;
}

static NSAttributedString *project(NSDictionary *data) {
    NSString *text = data[@"text"];
    NSArray *spans = data[@"spans"];
    NSColor *ink = rgb(data[@"ink"]);
    if (![text isKindOfClass:NSString.class] || text.length > 5 * 1024 * 1024 ||
        ![spans isKindOfClass:NSArray.class] || spans.count % 3 || spans.count > 300000 ||
        !number(data[@"size"], 14, 32) || !number(data[@"leading"], 1.2, 2.1) ||
        !number(data[@"gap"], 0.2, 1.6) || !number(data[@"serif"], 0, 1) || !ink) return nil;
    double size = [data[@"size"] doubleValue];
    BOOL serif = [data[@"serif"] boolValue];
    NSMutableParagraphStyle *style = [NSMutableParagraphStyle new];
    style.minimumLineHeight = [data[@"leading"] doubleValue] * size;
    style.paragraphSpacing = [data[@"gap"] doubleValue] * size;
    NSMutableAttributedString *value = [[NSMutableAttributedString alloc] initWithString:text attributes:@{
        NSForegroundColorAttributeName: ink, NSFontAttributeName: face(size, serif, NO),
        NSParagraphStyleAttributeName: style
    }];
    NSArray *formats = @[
        @{NSFontAttributeName: face(size, serif, YES)},
        @{NSObliquenessAttributeName: @0.18},
        @{NSFontAttributeName: [NSFont monospacedSystemFontOfSize:size * 0.88 weight:NSFontWeightRegular]},
        @{NSStrikethroughStyleAttributeName: @1},
        @{NSFontAttributeName: face(size * 2.1, serif, YES)},
        @{NSFontAttributeName: face(size * 1.57, serif, YES)},
        @{NSFontAttributeName: face(size * 1.23, serif, YES)}
    ];
    [value beginEditing];
    for (NSUInteger i = 0; i < spans.count; i += 3) {
        if (!number(spans[i], 0, text.length) || !number(spans[i+1], 0, text.length) ||
            !number(spans[i+2], 0, formats.count - 1)) return nil;
        NSRange range = NSMakeRange([spans[i] unsignedIntegerValue], [spans[i+1] unsignedIntegerValue]);
        if (NSMaxRange(range) > text.length) return nil;
        [value addAttributes:formats[[spans[i+2] unsignedIntegerValue]] range:range];
    }
    [value endEditing];
    return value;
}

static void detach(SidelitReadingPane *pane, NSView *web) {
    if (!pane) return;
    if (web.window.firstResponder == pane.page) [web.window makeFirstResponder:web];
    [pane removeFromSuperview];
    pane.page.string = @"";
}

static int route(NSView *web, const unsigned char *bytes, size_t length) {
    SidelitReadingPane *pane = nil;
    for (NSView *child in web.subviews) {
        if ([child isKindOfClass:SidelitReadingPane.class]) { pane = (id)child; break; }
    }
    if (!length) { detach(pane, web); return 0; }
    NSData *json = [NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO];
    NSDictionary *data = [NSJSONSerialization JSONObjectWithData:json options:0 error:nil];
    if (![data isKindOfClass:NSDictionary.class] || ![data[@"version"] isEqual:@1]) return -1;
    NSString *key = data[@"session"];
    NSString *op = data[@"op"];
    if (![key isKindOfClass:NSString.class] || !key.length || key.length > 64 ||
        ![op isKindOfClass:NSString.class]) return -1;
    if ([op isEqual:@"mount"]) {
        detach(pane, web);
        pane = [[SidelitReadingPane alloc] initWithFrame:web.bounds];
        pane.hidden = YES;
        pane.session = key;
        pane.hasVerticalScroller = YES;
        pane.autohidesScrollers = YES;
        pane.drawsBackground = NO;
        NSTextView *page = [[NSTextView alloc] initUsingTextLayoutManager:YES];
        page.frame = NSMakeRect(0, 0, pane.contentSize.width, pane.contentSize.height);
        page.minSize = NSMakeSize(0, 0);
        page.maxSize = NSMakeSize(CGFLOAT_MAX, CGFLOAT_MAX);
        page.verticallyResizable = YES;
        page.horizontallyResizable = NO;
        page.autoresizingMask = NSViewWidthSizable;
        page.textContainer.widthTracksTextView = YES;
        page.textContainerInset = NSMakeSize(12, 26);
        page.editable = NO;
        page.selectable = NO;
        page.allowsUndo = NO;
        page.automaticLinkDetectionEnabled = NO;
        page.automaticDataDetectionEnabled = NO;
        page.accessibilityLabel = @"Mac Text View";
        pane.page = page;
        pane.documentView = page;
        [web addSubview:pane];
        return 0;
    }
    if (![key isEqual:pane.session]) return [op isEqual:@"close"] ? 0 : -1;
    NSTextView *page = pane.page;
    if ([op isEqual:@"close"]) { detach(pane, web); return 0; }
    if ([op isEqual:@"hide"]) {
        pane.hidden = YES;
        if (web.window.firstResponder == page) [web.window makeFirstResponder:web];
        return 0;
    }
    if ([op isEqual:@"place"]) {
        for (NSString *name in @[@"x", @"y", @"w", @"h"])
            if (!number(data[name], 0, 1)) return -1;
        NSRect bounds = web.bounds;
        double h = [data[@"h"] doubleValue] * bounds.size.height;
        double y = [data[@"y"] doubleValue] * bounds.size.height;
        NSRect frame = NSMakeRect(bounds.origin.x + [data[@"x"] doubleValue] * bounds.size.width,
            web.isFlipped ? NSMinY(bounds) + y : NSMaxY(bounds) - y - h,
            [data[@"w"] doubleValue] * bounds.size.width, h);
        pane.frame = NSIntersectionRect(bounds, frame);
        pane.hidden = NSIsEmptyRect(pane.frame) || !page.string.length;
        return 0;
    }
    if ([op isEqual:@"show"]) {
        NSColor *paper = rgb(data[@"paper"]);
        NSAttributedString *body = project(data);
        if (!body || !paper || !number(data[@"complete"], 0, 1) || pane.complete) return -1;
        pane.complete = [data[@"complete"] boolValue];
        page.backgroundColor = paper;
        [page.textStorage setAttributedString:body];
        page.selectable = pane.complete;
        [page scrollPoint:NSZeroPoint];
        [pane.contentView setBoundsOrigin:NSZeroPoint];
        return 0;
    }
    if ([op isEqual:@"find"] && pane.complete && !pane.hidden) {
        NSString *query = data[@"query"];
        if (![query isKindOfClass:NSString.class] || !query.length || query.length > 4096 ||
            !number(data[@"direction"], -1, 1)) return -1;
        NSInteger dir = [data[@"direction"] integerValue];
        NSRange from = page.selectedRange;
        NSString *text = page.string;
        if (NSMaxRange(from) > text.length) return -1;
        NSUInteger start = dir > 0 ? NSMaxRange(from) : 0;
        NSUInteger end = dir < 0 ? from.location : text.length;
        NSStringCompareOptions options = NSCaseInsensitiveSearch | (dir < 0 ? NSBackwardsSearch : 0);
        NSRange hit = [text rangeOfString:query options:options range:NSMakeRange(start, end-start)];
        if (hit.location == NSNotFound && dir) hit = [text rangeOfString:query options:options];
        if (hit.location == NSNotFound) return 0;
        page.selectedRange = hit;
        [page scrollRangeToVisible:hit];
        [pane displayIfNeeded];
        NSRect screen = [page firstRectForCharacterRange:hit actualRange:NULL];
        NSRect box = [page convertRect:[page.window convertRectFromScreen:screen] fromView:nil];
        return page.textLayoutManager && NSEqualRanges(page.selectedRange, hit) &&
            !NSIsEmptyRect(box) && NSIntersectsRect(page.visibleRect, box) ? 1 : -1;
    }
    return -1;
}

int sidelit_reader(void *raw, const unsigned char *bytes, size_t length) {
    @autoreleasepool {
        if (![NSThread isMainThread]) return -1;
        @try { return route((__bridge NSView *)raw, bytes, length); }
        @catch (NSException *exception) { return -1; }
    }
}
